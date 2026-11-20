import { createFileRoute } from "@tanstack/react-router";
import { useQueryClient } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { requireCapabilityAccess } from "@/features/management/authorization";
import { managementKeys } from "@/features/management/query-keys";
import {
  useCurrentProfile,
  useOperationalGroupMemberships,
  useTeam,
  useTeamAccessStatuses,
} from "@/features/management/queries";
import { canAccess } from "@/features/management/access-control";
import { portfolioKeys } from "@/features/portfolio/query-keys";
import {
  invalidatePortfolioOverview,
  useAmOperationOverview,
  useClientsData,
} from "@/features/portfolio/queries";
import {
  deactivateAccountManager,
  cancelTeamInvitation,
  inviteAccountManager,
  reactivateAccountManager,
  resendTeamInvitation,
  setTeamMemberRole,
} from "@/lib/team.functions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Chip } from "@/components/app/chip";
import { SummaryCard } from "@/components/app/summary-card";
import { AccountManager, amDisplayName, formatDate, type UserRole } from "@/lib/am";
import type { TeamAccessStatus } from "@/lib/team-access";

export const Route = createFileRoute("/_authenticated/team")({
  head: () => ({
    meta: [
      { title: "Team | Media Buying Hub" },
      {
        name: "description",
        content: "Manage account managers: invite, deactivate and hand over portfolios.",
      },
      { property: "og:title", content: "Team | Media Buying Hub" },
      { property: "og:description", content: "Account manager administration." },
    ],
  }),
  beforeLoad: requireCapabilityAccess("team.manage"),
  component: TeamPage,
});

function TeamPage() {
  const { data: team, isLoading } = useTeam();
  const {
    data: accessStatuses,
    isLoading: accessLoading,
    isError: accessError,
  } = useTeamAccessStatuses();
  const { data: amRows } = useAmOperationOverview();
  const { data: clientsData } = useClientsData();
  const { data: groupMemberships, isError: groupMembershipsError } =
    useOperationalGroupMemberships();
  const { data: currentProfile } = useCurrentProfile();
  const queryClient = useQueryClient();
  const [showInvite, setShowInvite] = useState(false);
  const [leaving, setLeaving] = useState<AccountManager | null>(null);
  const [changingRoleId, setChangingRoleId] = useState<string | null>(null);
  const [inviteActionId, setInviteActionId] = useState<string | null>(null);

  const members = team ?? [];
  const active = members.filter((m) => m.is_active);
  const portfolioRecipients = active.filter((member) => member.role !== "tech");
  const canManageRoles = canAccess(currentProfile?.role, "roles.manage");
  const accessByProfile = useMemo(
    () => new Map((accessStatuses ?? []).map((status) => [status.profileId, status])),
    [accessStatuses],
  );
  const activeAccessCount =
    accessStatuses?.filter((status) => status.state === "active").length ?? 0;
  const pendingInviteCount =
    accessStatuses?.filter((status) => status.state === "pending").length ?? 0;
  const accessSummaryUnavailable = accessLoading || accessError;

  const clientsByAm = useMemo(() => {
    const map = new Map<string, number>();
    for (const r of amRows ?? []) if (r.am_id) map.set(r.am_id, r.clients);
    return map;
  }, [amRows]);
  const clientNamesByAm = useMemo(() => {
    const map = new Map<string, string[]>();
    for (const { client } of clientsData ?? []) {
      if (!client.assigned_am_id) continue;
      const names = map.get(client.assigned_am_id) ?? [];
      names.push(client.name);
      map.set(client.assigned_am_id, names);
    }
    return map;
  }, [clientsData]);
  const groupNamesByProfile = useMemo(() => {
    const map = new Map<string, string[]>();
    for (const membership of groupMemberships ?? []) {
      const names = map.get(membership.profile_id) ?? [];
      names.push(membership.group_name);
      map.set(membership.profile_id, names);
    }
    return map;
  }, [groupMemberships]);

  async function refresh() {
    await queryClient.invalidateQueries({ queryKey: managementKeys.team() });
    await queryClient.invalidateQueries({ queryKey: managementKeys.teamAccess() });
    await queryClient.invalidateQueries({ queryKey: managementKeys.accountManagers() });
    await queryClient.invalidateQueries({ queryKey: managementKeys.groupMemberships() });
    await queryClient.invalidateQueries({ queryKey: portfolioKeys.clients() });
    await invalidatePortfolioOverview(queryClient);
  }

  async function changeRole(member: AccountManager, role: UserRole) {
    if (role === member.role) return;
    setChangingRoleId(member.id);
    try {
      await setTeamMemberRole({
        data: { profileId: member.id, role },
      });
      toast.success(`${amDisplayName(member)} is now ${roleLabel(role).toLowerCase()}`);
      await refresh();
    } catch (e) {
      toast.error("Couldn't change the role", { description: (e as Error).message });
    }
    setChangingRoleId(null);
  }

  async function reactivate(member: AccountManager) {
    try {
      await reactivateAccountManager({ data: { profileId: member.id } });
      toast.success(`${amDisplayName(member)} can sign in again`);
      await refresh();
    } catch (e) {
      toast.error("Couldn't restore access", { description: (e as Error).message });
    }
  }

  async function resendInvite(member: AccountManager) {
    setInviteActionId(member.id);
    try {
      const result = await resendTeamInvitation({ data: { profileId: member.id } });
      toast.success(`Invite resent to ${result.email}`);
      await refresh();
    } catch (e) {
      toast.error("Couldn't resend the invite", { description: (e as Error).message });
    } finally {
      setInviteActionId(null);
    }
  }

  async function cancelInvite(member: AccountManager) {
    const confirmed = window.confirm(
      `Cancel the invitation for ${amDisplayName(member)}? The pending account will be removed.`,
    );
    if (!confirmed) return;

    setInviteActionId(member.id);
    try {
      await cancelTeamInvitation({ data: { profileId: member.id } });
      toast.success(`Invitation for ${amDisplayName(member)} cancelled`);
      await refresh();
    } catch (e) {
      toast.error("Couldn't cancel the invite", { description: (e as Error).message });
    } finally {
      setInviteActionId(null);
    }
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight">Team</h1>
          <p className="text-sm text-muted-foreground">
            Account managers, their portfolio size and who can sign in.
          </p>
        </div>
        <Button size="sm" onClick={() => setShowInvite((s) => !s)}>
          {showInvite ? "Cancel" : "Invite account manager"}
        </Button>
      </div>

      {showInvite && (
        <InviteForm
          onDone={async () => {
            setShowInvite(false);
            await refresh();
          }}
        />
      )}

      {leaving && (
        <OffboardForm
          key={leaving.id}
          member={leaving}
          colleagues={portfolioRecipients.filter((m) => m.id !== leaving.id)}
          clientCount={clientsByAm.get(leaving.id) ?? 0}
          clientNames={clientNamesByAm.get(leaving.id) ?? []}
          groupNames={groupNamesByProfile.get(leaving.id) ?? []}
          groupImpactUnavailable={groupMembershipsError}
          onDone={async () => {
            setLeaving(null);
            await refresh();
          }}
          onCancel={() => setLeaving(null)}
        />
      )}

      {accessError && (
        <div className="rounded-lg border border-warning/40 bg-warning/10 px-4 py-3 text-sm text-foreground">
          Authentication status is temporarily unavailable. Team profiles are still shown, but
          invitation actions are disabled.
        </div>
      )}

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        <SummaryCard
          label="Active access"
          value={accessSummaryUnavailable ? "—" : String(activeAccessCount)}
        />
        <SummaryCard
          label="Pending invites"
          value={accessSummaryUnavailable ? "—" : String(pendingInviteCount)}
        />
        <SummaryCard label="Managers" value={String(active.filter((m) => m.is_manager).length)} />
        <SummaryCard label="Deactivated" value={String(members.length - active.length)} />
        <SummaryCard
          label="Unassigned clients"
          value={String((amRows ?? []).find((r) => !r.am_id)?.clients ?? 0)}
          hint="no AM responsible"
        />
      </div>

      <div className="overflow-x-auto rounded-lg border border-border bg-card">
        <table className="w-full text-sm">
          <thead className="border-b border-border bg-muted/50 text-left text-xs uppercase tracking-wide text-muted-foreground">
            <tr>
              <th className="px-3 py-2 font-medium">Name</th>
              <th className="px-3 py-2 font-medium">Email</th>
              <th className="px-3 py-2 font-medium">Role</th>
              <th className="px-3 py-2 font-medium">Access</th>
              <th className="px-3 py-2 font-medium">Clients</th>
              <th className="px-3 py-2 font-medium">Since</th>
              <th className="px-3 py-2 font-medium" />
            </tr>
          </thead>
          <tbody>
            {isLoading && (
              <tr>
                <td colSpan={7} className="px-3 py-6 text-center text-muted-foreground">
                  Loading...
                </td>
              </tr>
            )}
            {members.map((m) => {
              const access = accessByProfile.get(m.id);
              const pending = access?.state === "pending";
              const memberClientCount = clientsByAm.get(m.id) ?? 0;
              return (
                <tr key={m.id} className="border-b border-border last:border-0 hover:bg-muted/40">
                  <td className="px-3 py-2">
                    <span
                      className={m.is_active ? "font-medium" : "font-medium text-muted-foreground"}
                    >
                      {amDisplayName(m)}
                    </span>
                    {!m.is_active && (
                      <span className="ml-2">
                        <Chip>
                          deactivated {m.deactivated_at ? formatDate(m.deactivated_at) : ""}
                        </Chip>
                      </span>
                    )}
                  </td>
                  <td className="px-3 py-2 text-xs text-muted-foreground">{m.email ?? "—"}</td>
                  <td className="px-3 py-2">
                    <RoleChip role={m.role} />
                  </td>
                  <td className="px-3 py-2">
                    <AccessChip status={access} loading={accessLoading} unavailable={accessError} />
                  </td>
                  <td className="px-3 py-2 tabular-nums text-muted-foreground">
                    {m.is_active ? memberClientCount : "—"}
                  </td>
                  <td className="px-3 py-2 text-xs text-muted-foreground">
                    {formatDate(m.created_at)}
                  </td>
                  <td className="px-3 py-2 text-right text-xs">
                    {m.id === currentProfile?.id ? (
                      <span className="text-muted-foreground">Current account</span>
                    ) : pending ? (
                      <>
                        <button
                          type="button"
                          className="text-muted-foreground hover:text-foreground hover:underline"
                          onClick={() => resendInvite(m)}
                          disabled={inviteActionId === m.id}
                        >
                          {inviteActionId === m.id ? "Working..." : "Resend invite"}
                        </button>
                        <span className="mx-1 text-border">·</span>
                        <button
                          type="button"
                          className="text-muted-foreground hover:text-destructive hover:underline"
                          onClick={() => cancelInvite(m)}
                          disabled={inviteActionId === m.id}
                        >
                          Cancel invite
                        </button>
                      </>
                    ) : m.is_active ? (
                      <>
                        {canManageRoles && (
                          <>
                            <select
                              aria-label={`Role for ${amDisplayName(m)}`}
                              value={m.role}
                              onChange={(event) => changeRole(m, event.target.value as UserRole)}
                              disabled={changingRoleId === m.id}
                              className="h-7 rounded-md border border-input bg-background px-2 text-xs"
                            >
                              <option value="account_manager">Account manager</option>
                              <option value="tech" disabled={memberClientCount > 0}>
                                Tech{memberClientCount > 0 ? " — reassign clients first" : ""}
                              </option>
                              <option value="manager">Manager</option>
                              <option value="admin">Administrator</option>
                            </select>
                            <span className="mx-1 text-border">·</span>
                          </>
                        )}
                        {(currentProfile?.role === "admin" ||
                          (m.role !== "admin" && m.role !== "manager")) && (
                          <button
                            type="button"
                            className="text-muted-foreground hover:text-destructive hover:underline"
                            onClick={() => setLeaving(m)}
                          >
                            Offboard
                          </button>
                        )}
                      </>
                    ) : (
                      <button
                        type="button"
                        className="text-muted-foreground hover:text-foreground hover:underline"
                        onClick={() => reactivate(m)}
                      >
                        Restore access
                      </button>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <p className="text-xs text-muted-foreground">
        Inviting sends an email with a sign-up link — the person sets their own password.
        Offboarding blocks the login immediately and hands the portfolio over in the same step.
      </p>
    </div>
  );
}

function AccessChip({
  status,
  loading,
  unavailable,
}: {
  status: TeamAccessStatus | undefined;
  loading: boolean;
  unavailable: boolean;
}) {
  if (loading) return <Chip>checking...</Chip>;
  if (unavailable) return <Chip>unavailable</Chip>;
  if (!status)
    return <Chip tone="bg-destructive/10 text-destructive border-destructive/30">unknown</Chip>;

  if (status.state === "active") {
    return (
      <Chip tone="bg-success/12 text-success border-success/30">
        {status.lastSignInAt ? "active" : "activated"}
      </Chip>
    );
  }
  if (status.state === "pending") {
    return (
      <Chip tone="bg-warning/15 text-warning border-warning/40">
        pending{status.invitedAt ? ` since ${formatDate(status.invitedAt)}` : ""}
      </Chip>
    );
  }
  if (status.state === "deactivated") return <Chip>deactivated</Chip>;
  return (
    <Chip tone="bg-destructive/10 text-destructive border-destructive/30">auth unavailable</Chip>
  );
}

function RoleChip({ role }: { role: AccountManager["role"] }) {
  if (role === "admin") {
    return <Chip tone="bg-primary-soft text-primary">Administrator</Chip>;
  }
  if (role === "manager") {
    return <Chip tone="bg-primary/10 text-primary border-primary/30">Manager</Chip>;
  }
  if (role === "tech") {
    return <Chip tone="bg-warning-soft text-warning">Tech</Chip>;
  }
  return <Chip>Account manager</Chip>;
}

function roleLabel(role: UserRole) {
  if (role === "admin") return "Administrator";
  if (role === "manager") return "Manager";
  if (role === "tech") return "Tech";
  return "Account manager";
}

function InviteForm({ onDone }: { onDone: () => Promise<void> }) {
  const [email, setEmail] = useState("");
  const [fullName, setFullName] = useState("");
  const [saving, setSaving] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    try {
      await inviteAccountManager({ data: { email, fullName } });
      toast.success(`Invite sent to ${email.trim()}`);
      setEmail("");
      setFullName("");
      await onDone();
    } catch (err) {
      toast.error("Couldn't send the invite", { description: (err as Error).message });
    }
    setSaving(false);
  }

  return (
    <form onSubmit={submit} className="space-y-3 rounded-lg border border-border bg-card p-4">
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label htmlFor="invite-name">Full name</Label>
          <Input id="invite-name" value={fullName} onChange={(e) => setFullName(e.target.value)} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="invite-email">Email</Label>
          <Input
            id="invite-email"
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
        </div>
      </div>
      <p className="text-xs text-muted-foreground">
        Every invited user starts as an account manager. Another manager can promote them later.
      </p>
      <Button type="submit" size="sm" disabled={saving}>
        {saving ? "Sending..." : "Send invite"}
      </Button>
    </form>
  );
}

function OffboardForm({
  member,
  colleagues,
  clientCount,
  clientNames,
  groupNames,
  groupImpactUnavailable,
  onDone,
  onCancel,
}: {
  member: AccountManager;
  colleagues: AccountManager[];
  clientCount: number;
  clientNames: string[];
  groupNames: string[];
  groupImpactUnavailable: boolean;
  onDone: () => Promise<void>;
  onCancel: () => void;
}) {
  const [reassignTo, setReassignTo] = useState("");
  const [saving, setSaving] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (clientCount > 0 && !reassignTo) {
      toast.error("Choose who will receive this portfolio");
      return;
    }
    setSaving(true);
    try {
      const res = await deactivateAccountManager({
        data: { profileId: member.id, reassignToId: reassignTo || null },
      });
      toast.success(`${amDisplayName(member)} offboarded`, {
        description: res.moved ? `${res.moved} client(s) handed over` : "No clients to hand over",
      });
      await onDone();
    } catch (err) {
      toast.error("Couldn't offboard", { description: (err as Error).message });
    }
    setSaving(false);
  }

  return (
    <form
      onSubmit={submit}
      className="space-y-3 rounded-lg border border-destructive/40 bg-card p-4"
    >
      <div>
        <h2 className="text-sm font-semibold">Offboard {amDisplayName(member)}</h2>
        <p className="mt-0.5 text-xs text-muted-foreground">
          Review the impact before confirming. Nothing is deleted and historical authorship remains
          intact.
        </p>
      </div>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-lg border border-border bg-background p-3">
          <p className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
            Access
          </p>
          <p className="mt-1 text-sm font-medium">Blocked immediately</p>
        </div>
        <div className="rounded-lg border border-border bg-background p-3">
          <p className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
            Portfolio
          </p>
          <p className="mt-1 text-sm font-medium">
            {clientCount} client{clientCount === 1 ? "" : "s"} transferred
          </p>
        </div>
        <div className="rounded-lg border border-border bg-background p-3">
          <p className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
            Groups
          </p>
          <p className="mt-1 text-sm font-medium">
            {groupImpactUnavailable
              ? "Memberships will be removed"
              : `${groupNames.length} membership${groupNames.length === 1 ? "" : "s"} removed`}
          </p>
        </div>
        <div className="rounded-lg border border-border bg-background p-3">
          <p className="text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
            Future restore
          </p>
          <p className="mt-1 text-sm font-medium">Returns as account manager</p>
        </div>
      </div>
      {groupImpactUnavailable && (
        <p className="rounded-lg bg-warning-soft px-3 py-2 text-xs text-warning">
          Group details could not be loaded. Offboarding will still remove every operational group
          membership safely.
        </p>
      )}
      {(clientNames.length > 0 || groupNames.length > 0) && (
        <div className="grid gap-3 text-xs sm:grid-cols-2">
          {clientNames.length > 0 && (
            <div className="rounded-lg bg-muted/50 p-3">
              <p className="font-semibold text-foreground">Affected clients</p>
              <p className="mt-1 text-muted-foreground">
                {clientNames.slice(0, 6).join(", ")}
                {clientNames.length > 6 ? ` and ${clientNames.length - 6} more` : ""}
              </p>
            </div>
          )}
          {groupNames.length > 0 && (
            <div className="rounded-lg bg-muted/50 p-3">
              <p className="font-semibold text-foreground">Operational groups</p>
              <p className="mt-1 text-muted-foreground">{groupNames.join(", ")}</p>
            </div>
          )}
        </div>
      )}
      <div className="flex flex-wrap items-end gap-3">
        <div className="space-y-1.5">
          <Label>Hand the portfolio to{clientCount > 0 ? " *" : ""}</Label>
          <select
            value={reassignTo}
            onChange={(e) => setReassignTo(e.target.value)}
            className="h-9 w-56 rounded-md border border-input bg-background px-2 text-sm"
            required={clientCount > 0}
          >
            <option value="">
              {clientCount > 0 ? "Select a new owner" : "No portfolio transfer"}
            </option>
            {colleagues.map((c) => (
              <option key={c.id} value={c.id}>
                {amDisplayName(c)}
              </option>
            ))}
          </select>
        </div>
        <Button
          type="submit"
          size="sm"
          variant="destructive"
          disabled={saving || (clientCount > 0 && !reassignTo)}
        >
          {saving ? "Offboarding..." : "Confirm offboarding"}
        </Button>
        <Button type="button" size="sm" variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
