import { createServerFn } from "@tanstack/react-start";
import type { SupabaseClient } from "@supabase/supabase-js";
import { requireActiveSupabaseAuth } from "@/features/management/active-auth-middleware";
import type { Database } from "@/integrations/supabase/types";
import { USER_ROLES, type UserRole } from "@/lib/am";
import { collectAuthUsers, teamAccessState, type TeamAccessStatus } from "@/lib/team-access";

/**
 * Team management runs on the server because creating and banning logins needs the
 * Supabase service-role key, which bypasses RLS and must never reach the browser.
 *
 * This file ships to the client bundle, so `client.server` is imported dynamically
 * inside the handlers only — never at the top level.
 *
 * Every handler re-checks that the caller is an active admin (Team & access is
 * admin only since Roles and access). The route guard and the hidden nav link are
 * convenience; this is the part that actually holds.
 */

type Ctx = { supabase: SupabaseClient<Database>; userId: string };

async function assertAdmin(context: Ctx, action = "manage the team") {
  const { data, error } = await context.supabase
    .from("profiles")
    .select("role, is_active")
    .eq("id", context.userId)
    .single();
  if (error) throw new Error("Could not verify your permissions.");
  if (data?.role !== "admin" || !data.is_active)
    throw new Error(`Only active administrators can ${action}.`);
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_CLIENT_ASSIGNMENTS = 1000;

export type ClientAssignment = { clientId: string; toProfileId: string };

/**
 * Shape check only. Who may be a client's Media Buyer (active admin, manager or Media
 * Buyer), duplicates and
 * existence are enforced by the database in private.apply_client_assignments.
 */
function parseClientAssignments(value: unknown): ClientAssignment[] {
  if (!Array.isArray(value)) throw new Error("Client assignments must be a list.");
  if (value.length > MAX_CLIENT_ASSIGNMENTS)
    throw new Error(`Move at most ${MAX_CLIENT_ASSIGNMENTS} clients at a time.`);
  return value.map((item: unknown) => {
    const entry = (item ?? {}) as Partial<ClientAssignment>;
    const clientId = typeof entry.clientId === "string" ? entry.clientId.trim() : "";
    const toProfileId = typeof entry.toProfileId === "string" ? entry.toProfileId.trim() : "";
    if (!UUID_PATTERN.test(clientId)) throw new Error("Each assignment needs a valid client.");
    if (!UUID_PATTERN.test(toProfileId)) throw new Error("Choose a new owner for each client.");
    return { clientId, toProfileId };
  });
}

function toRpcAssignments(assignments: ClientAssignment[]) {
  return assignments.map((a) => ({ client_id: a.clientId, to_profile_id: a.toProfileId }));
}

/**
 * Roles an invite can start with. Client Partner is set afterwards on the Team
 * screen, because it also links the person to an entry of the Client Partner list.
 */
export const INVITE_ROLES = [
  "viewer",
  "media_buyer",
  "manager",
  "admin",
] as const satisfies readonly UserRole[];
export type InviteRole = (typeof INVITE_ROLES)[number];

export const inviteAccountManager = createServerFn({ method: "POST" })
  .middleware([requireActiveSupabaseAuth])
  .validator((data: { email: string; fullName: string; role?: InviteRole }) => {
    const email = data.email?.trim().toLowerCase();
    const fullName = data.fullName?.trim();
    if (!email || !email.includes("@")) throw new Error("Enter a valid email address.");
    if (!fullName) throw new Error("Enter the person's name.");
    const role = data.role ?? "viewer";
    if (!INVITE_ROLES.includes(role)) throw new Error("Choose a valid role.");
    return { email, fullName, role };
  })
  .handler(async ({ data, context }) => {
    await assertAdmin(context as unknown as Ctx);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { getAppUrl } = await import("@/lib/app-url.server");
    const { authRedirectUrl } = await import("@/lib/app-url");
    const redirectTo = authRedirectUrl(getAppUrl(), "/auth/set-password");

    // Supabase emails the invite link; the person sets their own password.
    // handle_new_user() then creates the profile, taking the name from this metadata.
    const { data: invited, error } = await supabaseAdmin.auth.admin.inviteUserByEmail(data.email, {
      data: { full_name: data.fullName },
      redirectTo,
    });
    if (error) throw new Error(`Couldn't send the invite: ${error.message}`);

    const newId = invited?.user?.id;
    if (newId) {
      // The trigger already created the profile; make sure the name and role stick
      // even if the invite metadata arrives empty.
      const { error: profileError } = await supabaseAdmin
        .from("profiles")
        .update({
          full_name: data.fullName,
          role: data.role,
          is_active: true,
        })
        .eq("id", newId);
      if (profileError)
        throw new Error(`Invite sent, but the profile wasn't initialized: ${profileError.message}`);
    }

    return { ok: true as const, email: data.email };
  });

export const getTeamAccessStatuses = createServerFn({ method: "GET" })
  .middleware([requireActiveSupabaseAuth])
  .handler(async ({ context }) => {
    const ctx = context as unknown as Ctx;
    await assertAdmin(ctx);

    const { data: profiles, error: profilesError } = await ctx.supabase
      .from("profiles")
      .select("id, is_active");
    if (profilesError) throw new Error("Could not load the team's access status.");

    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    // One paged read of all auth users instead of one request per team member.
    const authUsers = await collectAuthUsers(async (page, perPage) => {
      const { data, error } = await supabaseAdmin.auth.admin.listUsers({ page, perPage });
      if (error) throw new Error("Could not load the team's sign-in details.");
      return data.users;
    });
    const statuses = (profiles ?? []).map((profile): TeamAccessStatus => {
      const user = authUsers.get(profile.id) ?? null;
      const confirmedAt = user?.email_confirmed_at ?? user?.confirmed_at ?? null;

      return {
        profileId: profile.id,
        state: teamAccessState({
          isActive: profile.is_active,
          authUserExists: Boolean(user),
          confirmedAt,
          invitedAt: user?.invited_at ?? null,
        }),
        invitedAt: user?.invited_at ?? null,
        confirmedAt,
        lastSignInAt: user?.last_sign_in_at ?? null,
      };
    });

    return statuses;
  });

export const resendTeamInvitation = createServerFn({ method: "POST" })
  .middleware([requireActiveSupabaseAuth])
  .validator((data: { profileId: string }) => {
    if (!data.profileId) throw new Error("Pick which invitation should be resent.");
    return { profileId: data.profileId };
  })
  .handler(async ({ data, context }) => {
    const ctx = context as unknown as Ctx;
    await assertAdmin(ctx);

    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: authData, error: authError } = await supabaseAdmin.auth.admin.getUserById(
      data.profileId,
    );
    const user = authData.user;
    if (authError || !user?.email) throw new Error("The pending invitation couldn't be found.");
    if (user.email_confirmed_at || user.confirmed_at)
      throw new Error("This person has already activated their account.");

    const { data: profile, error: profileError } = await ctx.supabase
      .from("profiles")
      .select("full_name, is_active")
      .eq("id", data.profileId)
      .single();
    if (profileError || !profile?.is_active)
      throw new Error("Only active pending invitations can be resent.");

    const { getAppUrl } = await import("@/lib/app-url.server");
    const { authRedirectUrl } = await import("@/lib/app-url");
    const redirectTo = authRedirectUrl(getAppUrl(), "/auth/set-password");
    const { error } = await supabaseAdmin.auth.admin.inviteUserByEmail(user.email, {
      data: { full_name: profile.full_name },
      redirectTo,
    });
    if (error) throw new Error(`Couldn't resend the invite: ${error.message}`);

    return { ok: true as const, email: user.email };
  });

export const cancelTeamInvitation = createServerFn({ method: "POST" })
  .middleware([requireActiveSupabaseAuth])
  .validator((data: { profileId: string }) => {
    if (!data.profileId) throw new Error("Pick which invitation should be cancelled.");
    return { profileId: data.profileId };
  })
  .handler(async ({ data, context }) => {
    const ctx = context as unknown as Ctx;
    await assertAdmin(ctx);
    if (data.profileId === ctx.userId) throw new Error("You can't cancel your own access.");

    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: authData, error: authError } = await supabaseAdmin.auth.admin.getUserById(
      data.profileId,
    );
    const user = authData.user;
    if (authError || !user) throw new Error("The pending invitation couldn't be found.");
    if (user.email_confirmed_at || user.confirmed_at)
      throw new Error("Activated accounts must be offboarded instead of cancelled.");

    const { count, error: clientsError } = await ctx.supabase
      .from("clients")
      .select("id", { count: "exact", head: true })
      .eq("assigned_am_id", data.profileId);
    if (clientsError) throw new Error("Could not verify this invitation's assignments.");
    if ((count ?? 0) > 0)
      throw new Error("Reassign this person's clients before cancelling the invitation.");

    const { error } = await supabaseAdmin.auth.admin.deleteUser(data.profileId);
    if (error) throw new Error(`Couldn't cancel the invite: ${error.message}`);

    return { ok: true as const };
  });

export const setTeamMemberRole = createServerFn({ method: "POST" })
  .middleware([requireActiveSupabaseAuth])
  .validator((data: { profileId: string; role: UserRole }) => {
    if (!data.profileId) throw new Error("Pick whose role should change.");
    if (!(USER_ROLES as readonly string[]).includes(data.role))
      throw new Error("Choose a valid role.");
    return { profileId: data.profileId, role: data.role };
  })
  .handler(async ({ data, context }) => {
    const ctx = context as unknown as Ctx;
    await assertAdmin(ctx, "change roles");

    if (data.profileId === ctx.userId) throw new Error("You can't change your own role.");

    const { error } = await ctx.supabase.rpc("set_user_role", {
      target_user_id: data.profileId,
      requested_role: data.role,
    });
    if (error) throw new Error(`Couldn't change the role: ${error.message}`);

    return { ok: true as const };
  });

export const deactivateAccountManager = createServerFn({ method: "POST" })
  .middleware([requireActiveSupabaseAuth])
  .validator(
    (data: {
      profileId: string;
      reassignToId: string | null;
      /** Optional split of the portfolio; clients not listed go to reassignToId. */
      assignments?: ClientAssignment[];
    }) => {
      if (!data.profileId) throw new Error("Pick who is leaving.");
      if (data.profileId === data.reassignToId)
        throw new Error("The portfolio must be assigned to someone else.");
      const assignments =
        data.assignments === undefined || data.assignments === null
          ? null
          : parseClientAssignments(data.assignments);
      if (assignments?.some((a) => a.toProfileId === data.profileId))
        throw new Error("Choose someone other than the person leaving for every client.");
      return {
        profileId: data.profileId,
        reassignToId: data.reassignToId || null,
        assignments,
      };
    },
  )
  .handler(async ({ data, context }) => {
    const ctx = context as unknown as Ctx;
    await assertAdmin(ctx);
    if (data.profileId === ctx.userId) throw new Error("You can't deactivate your own access.");

    const { data: target, error: targetError } = await ctx.supabase
      .from("profiles")
      .select("is_active")
      .eq("id", data.profileId)
      .single();
    if (targetError || !target) throw new Error("The team member couldn't be found.");
    if (!target.is_active) throw new Error("This account is already deactivated.");

    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

    // Block authentication first. If the transactional database RPC fails, the
    // ban is removed below so the two systems do not remain half-updated.
    const { error: banError } = await supabaseAdmin.auth.admin.updateUserById(data.profileId, {
      ban_duration: "876000h", // ~100 years; reversible with "none"
    });
    if (banError) throw new Error(`Couldn't block the login: ${banError.message}`);

    const { data: moved, error: offboardError } = await ctx.supabase.rpc("offboard_team_member", {
      target_user_id: data.profileId,
      ...(data.reassignToId ? { reassign_to_id: data.reassignToId } : {}),
      ...(data.assignments ? { client_assignments: toRpcAssignments(data.assignments) } : {}),
    });
    if (offboardError) {
      const { error: rollbackError } = await supabaseAdmin.auth.admin.updateUserById(
        data.profileId,
        { ban_duration: "none" },
      );
      if (rollbackError) {
        throw new Error(
          `Offboarding failed and the login rollback also failed. Restore access manually. ${offboardError.message}`,
        );
      }
      throw new Error(`Offboarding was rolled back: ${offboardError.message}`);
    }

    return { ok: true as const, moved: Number(moved ?? 0) };
  });

/**
 * Moves clients to new owners without offboarding anyone. All or nothing; returns how many
 * clients actually changed owner (rows already owned by the target are skipped).
 */
export const transferClients = createServerFn({ method: "POST" })
  .middleware([requireActiveSupabaseAuth])
  .validator((data: { assignments: ClientAssignment[] }) => {
    const assignments = parseClientAssignments(data?.assignments);
    if (assignments.length === 0) throw new Error("Choose at least one client to transfer.");
    const seen = new Set<string>();
    for (const a of assignments) {
      const key = a.clientId.toLowerCase();
      if (seen.has(key)) throw new Error("Each client can appear only once.");
      seen.add(key);
    }
    return { assignments };
  })
  .handler(async ({ data, context }) => {
    const ctx = context as unknown as Ctx;
    await assertAdmin(ctx);

    const { data: moved, error } = await ctx.supabase.rpc("transfer_clients", {
      assignments: toRpcAssignments(data.assignments),
    });
    if (error) throw new Error(`Couldn't transfer the clients: ${error.message}`);

    return { ok: true as const, moved: Number(moved ?? 0) };
  });

export const reactivateAccountManager = createServerFn({ method: "POST" })
  .middleware([requireActiveSupabaseAuth])
  .validator((data: { profileId: string }) => {
    if (!data.profileId) throw new Error("Pick who is coming back.");
    return { profileId: data.profileId };
  })
  .handler(async ({ data, context }) => {
    const ctx = context as unknown as Ctx;
    await assertAdmin(ctx);

    const { data: target, error: targetError } = await ctx.supabase
      .from("profiles")
      .select("is_active")
      .eq("id", data.profileId)
      .single();
    if (targetError || !target) throw new Error("The team member couldn't be found.");
    if (target.is_active) throw new Error("This account is already active.");

    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

    const { error: banError } = await supabaseAdmin.auth.admin.updateUserById(data.profileId, {
      ban_duration: "none",
    });
    if (banError) throw new Error(`Couldn't restore the login: ${banError.message}`);

    const { error } = await ctx.supabase.rpc("reactivate_team_member", {
      target_user_id: data.profileId,
    });
    if (error) {
      const { error: rollbackError } = await supabaseAdmin.auth.admin.updateUserById(
        data.profileId,
        { ban_duration: "876000h" },
      );
      if (rollbackError) {
        throw new Error(
          `Reactivation failed and the login rollback also failed. Review access manually. ${error.message}`,
        );
      }
      throw new Error(`Reactivation was rolled back: ${error.message}`);
    }

    return { ok: true as const };
  });
