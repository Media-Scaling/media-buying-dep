import { createFileRoute } from "@tanstack/react-router";
import { useQueryClient } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { requireCapabilityAccess } from "@/features/management/authorization";
import {
  useCurrentProfile,
  useOperationalGroupMemberships,
  useTeam,
  useTeamAccessStatuses,
} from "@/features/management/queries";
import { canAccess } from "@/features/management/access-control";
import { useAmOperationOverview, useClientsData } from "@/features/portfolio/queries";
import { invalidateAfterWrite } from "@/features/data-sync";
import {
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
import { QueryFeedback } from "@/components/app/query-feedback";
import { StatGrid } from "@/components/app/stat-card";
import { SummaryCard } from "@/components/app/summary-card";
import { AccountManager, amDisplayName, formatDate, type UserRole } from "@/lib/am";
import type { TeamAccessStatus } from "@/lib/team-access";
import { PageHeader } from "@/components/app/page-band";
import { UserAvatar } from "@/components/app/user-avatar";
import { OffboardForm } from "@/features/management/components/offboard-form";
import {
  portfolioRecipients,
  type PortfolioClient,
} from "@/features/management/portfolio-recipients";
import { TransferClientsDialog } from "@/features/management/components/transfer-clients-dialog";

export const Route = createFileRoute("/_authenticated/team")({
  head: () => ({
    meta: [
      { title: "Team | Media Buying Hub" },
      {
        name: "description",
        content:
          "Manage the team and Client Partners: invite, deactivate and hand over portfolios.",
      },
      { property: "og:title", content: "Team | Media Buying Hub" },
      { property: "og:description", content: "Team and access administration." },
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
  const [transferring, setTransferring] = useState<AccountManager | null>(null);
  const [changingRoleId, setChangingRoleId] = useState<string | null>(null);
  const [inviteActionId, setInviteActionId] = useState<string | null>(null);

  const members = team ?? [];
  const active = members.filter((m) => m.is_active);
  const canManageRoles = canAccess(currentProfile?.role, "roles.manage");
  // transferClients is limited to administrators and managers on the server.
  const canTransfer = currentProfile?.role === "admin" || currentProfile?.role === "manager";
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
  const clientsByOwner = useMemo(() => {
    const map = new Map<string, PortfolioClient[]>();
    for (const { client } of clientsData ?? []) {
      if (!client.assigned_am_id) continue;
      const owned = map.get(client.assigned_am_id) ?? [];
      owned.push({ id: client.id, name: client.name });
      map.set(client.assigned_am_id, owned);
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
    await invalidateAfterWrite(queryClient, "team");
  }

  async function refreshAfterTransfer() {
    // Ownership lives on clients, so every client screen refreshes too.
    await invalidateAfterWrite(queryClient, "team", "clients");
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
    <div className="space-y-6">
      <PageHeader
        eyebrow="Settings"
        title="Team & access"
        description="The Media Buying team and Client Partners: roles, portfolio size and who can sign in."
        actions={
          <Button
            size="sm"
            variant={showInvite ? "outline" : "cta"}
            onClick={() => setShowInvite((s) => !s)}
          >
            {showInvite ? "Cancel" : "Invite teammate"}
          </Button>
        }
      />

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
          colleagues={portfolioRecipients(members, leaving.id)}
          clientCount={clientsByAm.get(leaving.id) ?? 0}
          clients={clientsByOwner.get(leaving.id) ?? []}
          groupNames={groupNamesByProfile.get(leaving.id) ?? []}
          groupImpactUnavailable={groupMembershipsError}
          onDone={async () => {
            setLeaving(null);
            await refreshAfterTransfer();
          }}
          onCancel={() => setLeaving(null)}
        />
      )}

      {transferring && (
        <TransferClientsDialog
          key={transferring.id}
          member={transferring}
          clients={clientsByOwner.get(transferring.id) ?? []}
          recipients={portfolioRecipients(members, transferring.id)}
          onOpenChange={(open) => {
            if (!open) setTransferring(null);
          }}
          onDone={async () => {
            setTransferring(null);
            await refreshAfterTransfer();
          }}
        />
      )}

      {accessError && (
        <div className="rounded-lg bg-warning-soft px-4 py-3 text-sm text-foreground">
          Authentication status is temporarily unavailable. Team profiles are still shown, but
          invitation actions are disabled.
        </div>
      )}

      <StatGrid count={5}>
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
          hint="no Client Partner"
        />
      </StatGrid>

      <div className="overflow-x-auto rounded-xl bg-card shadow-card">
        <table className="w-full min-w-[920px] text-sm">
          <thead className="border-b border-separator bg-sunk text-left">
            <tr>
              <th className="h-9 px-3 font-semibold">Name</th>
              <th className="h-9 px-3 font-semibold">Email</th>
              <th className="h-9 px-3 font-semibold">Role</th>
              <th className="h-9 px-3 font-semibold">Access</th>
              <th className="h-9 px-3 font-semibold">Clients</th>
              <th className="h-9 px-3 font-semibold">Since</th>
              <th className="h-9 px-3 font-semibold" />
            </tr>
          </thead>
          <tbody>
            {isLoading && (
              <tr>
                <td colSpan={7} className="px-4 py-6">
                  <QueryFeedback
                    error={false}
                    loadingLabel="Loading..."
                    errorLabel=""
                    onRetry={() => undefined}
                  />
                </td>
              </tr>
            )}
            {members.map((m) => {
              const access = accessByProfile.get(m.id);
              const pending = access?.state === "pending";
              const memberClientCount = clientsByAm.get(m.id) ?? 0;
              return (
                <tr
                  key={m.id}
                  className="border-b border-separator transition-colors last:border-0 hover:bg-muted/40"
                >
                  <td className="px-3 py-2.5">
                    <div className="flex items-center gap-2.5">
                      <UserAvatar
                        name={amDisplayName(m)}
                        src={m.avatar_url}
                        className={m.is_active ? "size-7" : "size-7 opacity-60"}
                        fallbackClassName="text-[10px]"
                      />
                      <div className="min-w-0">
                        <span
                          className={
                            m.is_active ? "font-medium" : "font-medium text-muted-foreground"
                          }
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
                        {m.job_title && (
                          <span className="block text-xs text-muted-foreground">{m.job_title}</span>
                        )}
                      </div>
                    </div>
                  </td>
                  <td className="px-3 py-2.5 text-muted-foreground">{m.email ?? "—"}</td>
                  <td className="px-3 py-2.5">
                    <RoleChip role={m.role} />
                  </td>
                  <td className="px-3 py-2.5">
                    <AccessChip status={access} loading={accessLoading} unavailable={accessError} />
                  </td>
                  <td className="px-3 py-2.5 tabular-nums text-muted-foreground">
                    {m.is_active ? memberClientCount : "—"}
                  </td>
                  <td className="px-3 py-2.5 text-muted-foreground">{formatDate(m.created_at)}</td>
                  <td className="px-3 py-2.5 text-right text-[13px] whitespace-nowrap">
                    {canTransfer && m.is_active && !pending && memberClientCount > 0 && (
                      <>
                        <button
                          type="button"
                          className="text-muted-foreground hover:text-foreground hover:underline"
                          onClick={() => setTransferring(m)}
                        >
                          Transfer clients
                        </button>
                        <span className="mx-1 text-border">·</span>
                      </>
                    )}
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
                              <option value="viewer" disabled={memberClientCount > 0}>
                                Viewer{memberClientCount > 0 ? " — reassign clients first" : ""}
                              </option>
                              <option value="account_manager">Client Partner</option>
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
  if (role === "viewer") {
    return <Chip tone="bg-grey-soft text-muted-foreground">Viewer</Chip>;
  }
  return <Chip>Client Partner</Chip>;
}

function roleLabel(role: UserRole) {
  if (role === "admin") return "Administrator";
  if (role === "manager") return "Manager";
  if (role === "tech") return "Tech";
  if (role === "viewer") return "Viewer";
  return "Client Partner";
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
    <form onSubmit={submit} className="space-y-3 rounded-xl bg-card p-4 shadow-card sm:p-5">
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
        Every invited user starts as a Client Partner. Another manager can promote them later.
      </p>
      <Button type="submit" size="sm" disabled={saving}>
        {saving ? "Sending..." : "Send invite"}
      </Button>
    </form>
  );
}
