import { createFileRoute, Link } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { useAccountManagers, useCurrentProfile } from "@/features/management/queries";
import { useAmOperationOverview, useClientRiskOverview } from "@/features/portfolio/queries";
import {
  clientStatusFor,
  clientStatusTone,
  useClientStatuses,
} from "@/features/portfolio/client-statuses";
import { usePublishedChecklistDefinition } from "@/features/process/queries";
import { Chip } from "@/components/app/chip";
import { Button } from "@/components/ui/button";
import {
  ClientRiskRow,
  ROAS_TARGET,
  STALE_DAYS,
  amDisplayName,
  blendedRoas,
  fmtMoney,
  fmtRoas,
  isInactiveStatus,
  onlyActive,
  pct,
} from "@/lib/am";
import { compareOperationalRows, needsOperationalAction, riskSignals } from "@/features/operations";

export const Route = createFileRoute("/_authenticated/dashboard")({
  head: () => ({
    meta: [
      { title: "Dashboard | Media Buying Hub" },
      {
        name: "description",
        content:
          "What needs attention today across the portfolio, where clients are stuck, and how the media is performing.",
      },
      { property: "og:title", content: "Dashboard | Media Buying Hub" },
      { property: "og:description", content: "What needs attention today across the portfolio." },
    ],
  }),
  component: DashboardPage,
});

function todayLabel() {
  return new Date().toLocaleDateString("en-US", { weekday: "long", day: "numeric", month: "long" });
}

function DashboardPage() {
  const { data: riskData, isLoading, error } = useClientRiskOverview();
  const { data: profile } = useCurrentProfile();
  const { data: amRows } = useAmOperationOverview();
  const { data: accountManagers } = useAccountManagers();
  const { data: checklistDefinition } = usePublishedChecklistDefinition();
  const { data: clientStatuses } = useClientStatuses();
  const [scope, setScope] = useState<"mine" | "all">("mine");

  const all = useMemo(() => riskData ?? [], [riskData]);
  const mine = useMemo(
    () => (profile ? all.filter((r) => r.assigned_am_id === profile.id) : []),
    [all, profile],
  );
  const isManager = Boolean(profile?.is_manager);
  // A troca de escopo é uma ferramenta de gestão. Para AMs, o próprio RLS já
  // entrega somente a carteira individual.
  const canScope = isManager && mine.length > 0;
  const scoped = canScope && scope === "mine" ? mine : all;
  // Inactive accounts are not worked actively: every indicator below ignores them.
  const rows = useMemo(() => onlyActive(scoped), [scoped]);
  const inactiveCount = scoped.length - rows.length;

  const triage = useMemo(() => {
    const overdueSlots = rows.reduce((a, r) => a + r.overdue_slots, 0);
    const overdueCommitments = rows.reduce((a, r) => a + r.overdue_commitments, 0);
    const stuckInQa = rows.reduce((a, r) => a + r.stuck_in_qa, 0);
    const stale = rows.filter(
      (r) =>
        (r.status === "Start" || r.status === "Onboarding") &&
        r.checklist_done < r.checklist_total &&
        r.days_since_movement >= STALE_DAYS,
    ).length;
    const noTests = rows.filter((r) => r.products_filled === 0).length;
    return {
      overdueSlots,
      overdueCommitments,
      stuckInQa,
      stale,
      noTests,
      total: overdueSlots + overdueCommitments + stuckInQa + stale,
      allClear: overdueSlots === 0 && overdueCommitments === 0 && stuckInQa === 0 && stale === 0,
    };
  }, [rows]);

  const attention = useMemo(
    () => rows.filter(needsOperationalAction).sort(compareOperationalRows).slice(0, 6),
    [rows],
  );

  const checklistProgress = useMemo(() => {
    const tracked = rows.filter((row) => row.checklist_total > 0);
    return {
      incomplete: tracked.filter((row) => row.checklist_done < row.checklist_total),
      completed: tracked.filter((row) => row.checklist_done >= row.checklist_total).length,
      untracked: rows.length - tracked.length,
    };
  }, [rows]);

  // Each incomplete client lands in exactly one bar: its current phase in the
  // published checklist, or "Phase not in this version" (a client still on an
  // older checklist version whose phase no longer exists), so the bars always
  // add up to the incomplete total.
  const phases = useMemo(() => {
    const definitionPhases = checklistDefinition?.phases ?? [];
    const matchesPhase = (row: ClientRiskRow, phase: (typeof definitionPhases)[number]) =>
      row.current_phase_key
        ? row.current_phase_key === phase.phaseKey
        : row.current_phase === phase.phaseOrder;
    const bars = definitionPhases.map((phase) => ({
      key: phase.phaseKey,
      label: `${phase.phaseOrder}. ${phase.phaseName}`,
      count: checklistProgress.incomplete.filter((row) => matchesPhase(row, phase)).length,
    }));
    const unmatched = checklistProgress.incomplete.filter(
      (row) => !definitionPhases.some((phase) => matchesPhase(row, phase)),
    ).length;
    if (unmatched > 0) {
      bars.push({ key: "__other-version", label: "Phase not in this version", count: unmatched });
    }
    return bars;
  }, [checklistDefinition, checklistProgress.incomplete]);

  const money = useMemo(() => {
    const live = rows.filter((row) => row.status === "Live");
    const withReport = live.filter((row) => row.latest_period !== null);
    const spend = withReport.reduce((a, r) => a + Number(r.latest_spend ?? 0), 0);
    const revenue = withReport.reduce((a, r) => a + Number(r.latest_revenue ?? 0), 0);
    return {
      spend,
      blended: blendedRoas(revenue, spend),
      below: withReport.filter(
        (row) => row.latest_roas !== null && Number(row.latest_roas) < ROAS_TARGET,
      ).length,
      reported: withReport.length,
      live: live.length,
      noReport: live.length - withReport.length,
    };
  }, [rows]);

  const statusSummary = useMemo(
    () =>
      (clientStatuses ?? [])
        .map((status) => ({
          status,
          count: rows.filter(
            (row) => clientStatusFor(clientStatuses, row.status_id, row.status)?.id === status.id,
          ).length,
        }))
        .filter(({ status }) => !isInactiveStatus(status.legacy_status))
        .filter(({ status, count }) => status.is_active || count > 0),
    [clientStatuses, rows],
  );

  const amName = useMemo(() => {
    const map = new Map((accountManagers ?? []).map((am) => [am.id, amDisplayName(am)]));
    return (id: string | null) => (id ? (map.get(id) ?? "Unassigned") : "Unassigned");
  }, [accountManagers]);

  const perAm = useMemo(() => [...(amRows ?? [])].sort((a, b) => b.clients - a.clients), [amRows]);

  if (isLoading) return <p className="text-sm text-muted-foreground">Loading...</p>;
  if (error) return <p className="text-sm text-destructive">Couldn't load the dashboard.</p>;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-[26px] font-extrabold tracking-[-0.042em]">
            {profile ? `Hi, ${amDisplayName(profile).split(" ")[0]}` : "Dashboard"}
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {todayLabel()} · {rows.length} active client{rows.length === 1 ? "" : "s"}
            {!isManager || (canScope && scope === "mine")
              ? " assigned to you"
              : " in the portfolio"}
            {inactiveCount > 0 && ` · ${inactiveCount} inactive not counted`}
          </p>
        </div>
        {canScope && (
          <div className="flex gap-0.5 rounded-lg bg-muted p-1 text-[13px]">
            <button
              type="button"
              onClick={() => setScope("mine")}
              className={`rounded-md px-3 py-1.5 transition-colors ${scope === "mine" ? "bg-card font-semibold text-primary shadow-sm" : "text-muted-foreground hover:text-foreground"}`}
            >
              Mine
            </button>
            <button
              type="button"
              onClick={() => setScope("all")}
              className={`rounded-md px-3 py-1.5 transition-colors ${scope === "all" ? "bg-card font-semibold text-primary shadow-sm" : "text-muted-foreground hover:text-foreground"}`}
            >
              Everyone
            </button>
          </div>
        )}
      </div>

      {/* ---------- needs you today ---------- */}
      <section className="space-y-3">
        <div className="flex items-center gap-2.5">
          <h2
            className={`text-base font-bold tracking-[-0.022em] ${triage.allClear ? "" : "text-destructive"}`}
          >
            Needs you today
          </h2>
          {!triage.allClear && (
            <span className="rounded-md bg-destructive-soft px-2 py-0.5 text-[11px] font-semibold tabular-nums text-destructive">
              {triage.total}
            </span>
          )}
          <hr className="flex-1 border-0 border-t border-border" />
        </div>

        {triage.allClear ? (
          <div className="rounded-xl border border-border bg-card px-5 py-4 text-sm">
            Nothing overdue or blocked.{" "}
            <span className="text-muted-foreground">
              {triage.noTests > 0
                ? `${triage.noTests} client${triage.noTests === 1 ? "" : "s"} still have no product in test — that's the next move.`
                : "The portfolio is on track."}
            </span>
          </div>
        ) : (
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <TriageStat
              to="/test-slots"
              kind="Overdue"
              value={triage.overdueSlots}
              label="Test slots past due"
              tone="critical"
            />
            <TriageStat
              to="/commitments"
              kind="Overdue"
              value={triage.overdueCommitments}
              label="Commitments past due"
              tone="critical"
            />
            <TriageStat
              to="/test-slots"
              kind="Stalled"
              value={triage.stuckInQa}
              label="Stuck in Tech QA"
              tone="warning"
            />
            <TriageStat
              to="/clients"
              kind="Stalled"
              value={triage.stale}
              label={`No movement in ${STALE_DAYS}+ days`}
              tone="warning"
            />
            <TriageStat
              to="/test-slots"
              kind="Idle"
              value={triage.noTests}
              label="No test running"
              tone="muted"
            />
          </div>
        )}
      </section>

      {/* ---------- clients needing attention ---------- */}
      <section className="space-y-2">
        <div className="flex items-baseline justify-between gap-2">
          <h2 className="text-base font-bold tracking-[-0.022em]">Needs attention</h2>
          <p className="text-xs font-medium text-muted-foreground">most severe first</p>
        </div>
        <div className="rounded-xl border border-border bg-card">
          {attention.length === 0 ? (
            <p className="px-4 py-6 text-center text-sm text-muted-foreground">
              No client is flagged right now.
            </p>
          ) : (
            <div className="divide-y divide-border">
              {attention.map((r) => (
                <AttentionRow key={r.client_id} row={r} amName={amName(r.assigned_am_id)} />
              ))}
            </div>
          )}
        </div>
      </section>

      <div className="grid gap-4 lg:grid-cols-2">
        {/* ---------- where clients are stuck ---------- */}
        <section className="rounded-xl border border-border bg-card p-5">
          <h2 className="text-base font-bold tracking-[-0.022em]">Where the portfolio is stuck</h2>
          <p className="mt-0.5 text-xs text-muted-foreground">
            Current phase for {checklistProgress.incomplete.length} incomplete client
            {checklistProgress.incomplete.length === 1 ? "" : "s"} on checklist v
            {checklistDefinition?.versionNumber ?? "—"}.
          </p>
          {phases.length === 0 ? (
            <p className="mt-3 text-sm text-muted-foreground">No active checklist phases.</p>
          ) : checklistProgress.incomplete.length === 0 ? (
            <p className="mt-3 rounded-lg bg-success-soft px-3 py-2 text-sm text-success">
              No clients are currently stuck in the checklist.
            </p>
          ) : (
            <div className="mt-3 space-y-1.5">
              {phases.map((p) => (
                <div key={p.key} className="flex items-center gap-3 text-sm">
                  <span
                    className="w-32 shrink-0 truncate text-xs text-muted-foreground"
                    title={p.label}
                  >
                    {p.label}
                  </span>
                  <div className="h-1.5 flex-1 overflow-hidden rounded bg-muted">
                    <div
                      className="h-full rounded bg-primary"
                      style={{ width: `${pct(p.count, checklistProgress.incomplete.length)}%` }}
                    />
                  </div>
                  <span className="w-6 shrink-0 text-right text-xs tabular-nums text-muted-foreground">
                    {p.count}
                  </span>
                </div>
              ))}
            </div>
          )}
          <p className="mt-3 text-xs text-muted-foreground">
            {checklistProgress.completed} completed
            {checklistProgress.untracked > 0
              ? ` · ${checklistProgress.untracked} without active checklist items`
              : ""}
          </p>
        </section>

        {/* ---------- money + mix ---------- */}
        <section className="space-y-4">
          <div className="rounded-xl border border-border bg-card p-5">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h2 className="text-base font-bold tracking-[-0.022em]">Media performance</h2>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  Month to date, Live accounts only. Overlapping reports count each day once.
                </p>
              </div>
              {money.noReport > 0 && (
                <Chip tone="bg-warning-soft text-warning">Data incomplete</Chip>
              )}
            </div>
            <div className="mt-4 grid grid-cols-2 gap-x-4 gap-y-5 xl:grid-cols-4">
              <Figure
                label="Spend"
                value={money.reported > 0 ? fmtMoney(money.spend) : "—"}
                hint={money.reported > 0 ? "Month to date" : "No reports this month"}
              />
              <Figure
                label="Portfolio ROAS"
                value={money.blended === null ? "—" : fmtRoas(money.blended)}
                hint={`Target: ${ROAS_TARGET}x`}
                tone={
                  money.blended !== null && money.blended < ROAS_TARGET ? "critical" : undefined
                }
              />
              <Figure
                label="Below target"
                value={String(money.below)}
                hint={`Of ${money.reported} reported`}
                tone={money.below > 0 ? "warning" : undefined}
              />
              <Figure
                label="Report coverage"
                value={`${money.reported}/${money.live}`}
                hint="Live accounts"
                tone={money.noReport > 0 ? "warning" : undefined}
              />
            </div>
            <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-border pt-4">
              <div>
                <p className="text-sm font-medium">
                  {money.live === 0
                    ? "No Live accounts in this view."
                    : money.noReport > 0
                      ? `${money.noReport} Live account${money.noReport === 1 ? "" : "s"} without a report this month.`
                      : "All Live accounts have a report this month."}
                </p>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  Portfolio totals become more reliable as report coverage increases.
                </p>
              </div>
              <Button asChild size="sm">
                <Link to="/reports">Review reports</Link>
              </Button>
            </div>
          </div>

          <div className="rounded-xl border border-border bg-card p-5">
            <h2 className="text-base font-bold tracking-[-0.022em]">Status</h2>
            <div className="mt-3 flex flex-wrap gap-2">
              {statusSummary.map(({ status, count }) => (
                <span key={status.id} className="inline-flex items-center gap-1.5 text-sm">
                  <Chip tone={clientStatusTone(status.color)}>{status.name}</Chip>
                  <span className="tabular-nums text-muted-foreground">{count}</span>
                </span>
              ))}
            </div>
          </div>
        </section>
      </div>

      {/* ---------- team overview (manager only) ---------- */}
      {profile?.is_manager && (
        <section className="space-y-2">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="text-base font-bold tracking-[-0.022em]">Team overview</h2>
            <p className="text-xs text-muted-foreground">
              Funnel URL = shipped · Actual launch date reached = fully launched
            </p>
          </div>
          <div className="overflow-x-auto rounded-xl border border-border bg-card">
            <table className="w-full text-sm">
              <thead className="border-b border-border bg-muted/50 text-left text-xs uppercase tracking-wide text-muted-foreground">
                <tr>
                  <th className="px-3 py-2 font-medium">AM</th>
                  <th className="px-3 py-2 font-medium">Clients</th>
                  <th className="px-3 py-2 font-medium">Shipped</th>
                  <th className="px-3 py-2 font-medium">Launched</th>
                  <th className="px-3 py-2 font-medium">Stuck</th>
                  <th className="px-3 py-2 font-medium">Overdue</th>
                  <th className="px-3 py-2 font-medium">Due 7d</th>
                </tr>
              </thead>
              <tbody>
                {perAm.length === 0 && (
                  <tr>
                    <td colSpan={7} className="px-3 py-6 text-center text-muted-foreground">
                      No clients registered yet.
                    </td>
                  </tr>
                )}
                {perAm.map((r) => (
                  <tr
                    key={r.am_id ?? "unassigned"}
                    className="border-b border-border last:border-0"
                  >
                    <td className="px-3 py-2 font-medium">
                      {r.am_id ? (
                        amName(r.am_id)
                      ) : (
                        <span className="text-muted-foreground">Unassigned</span>
                      )}
                    </td>
                    <td className="px-3 py-2 tabular-nums text-muted-foreground">{r.clients}</td>
                    <td className="px-3 py-2 tabular-nums text-muted-foreground">
                      {r.funnels_shipped}
                    </td>
                    <td className="px-3 py-2 tabular-nums text-muted-foreground">
                      {r.fully_launched}
                    </td>
                    <td
                      className={`px-3 py-2 tabular-nums ${r.stuck_in_qa > 0 ? "text-warning" : "text-muted-foreground"}`}
                    >
                      {r.stuck_in_qa}
                    </td>
                    <td
                      className={`px-3 py-2 tabular-nums ${r.overdue_slots > 0 ? "font-medium text-destructive" : "text-muted-foreground"}`}
                    >
                      {r.overdue_slots}
                    </td>
                    <td className="px-3 py-2 tabular-nums text-muted-foreground">
                      {r.due_soon_slots}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}

function TriageStat({
  to,
  kind,
  value,
  label,
  tone,
}: {
  to: string;
  kind: string;
  value: number;
  label: string;
  tone: "critical" | "warning" | "muted";
}) {
  // Um contador em zero não é notícia: some em vez de virar ruído.
  if (value === 0) return null;

  const border = tone === "critical" ? "border-destructive/25" : "border-border";
  const number =
    tone === "critical" ? "text-destructive" : tone === "warning" ? "text-warning" : "";
  const caption =
    tone === "critical"
      ? "text-destructive"
      : tone === "warning"
        ? "text-warning"
        : "text-muted-foreground";

  return (
    <Link
      to={to}
      className={`rounded-xl border bg-card p-4 transition-colors hover:border-foreground/25 ${border}`}
    >
      <p className={`text-[11px] font-semibold uppercase tracking-[0.06em] ${caption}`}>{kind}</p>
      <p
        className={`mt-2.5 text-[28px] font-extrabold leading-none tracking-[-0.04em] tabular-nums ${number}`}
      >
        {value}
      </p>
      <p className="mt-2 text-xs text-muted-foreground">{label}</p>
    </Link>
  );
}

function Figure({
  label,
  value,
  hint,
  tone,
}: {
  label: string;
  value: string;
  hint?: string;
  tone?: "critical" | "warning" | undefined;
}) {
  const color = tone === "critical" ? "text-destructive" : tone === "warning" ? "text-warning" : "";
  return (
    <div>
      <p className="text-[11px] font-semibold uppercase tracking-[0.06em] text-muted-foreground">
        {label}
      </p>
      <p
        className={`mt-2 text-[22px] font-extrabold leading-none tracking-[-0.03em] tabular-nums ${color}`}
      >
        {value}
      </p>
      {hint && <p className="mt-1.5 text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
}

function initials(name: string) {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  const first = parts[0]?.[0] ?? "?";
  const second = parts.length > 1 ? (parts[parts.length - 1]?.[0] ?? "") : "";
  return `${first}${second}`.toUpperCase();
}

function AttentionRow({ row, amName }: { row: ClientRiskRow; amName: string }) {
  const signals = riskSignals(row);
  const hot = row.overdue_slots > 0 || row.overdue_commitments > 0;

  return (
    <Link
      to="/clients/$clientId"
      params={{ clientId: row.client_id }}
      className="flex items-center gap-3 py-3 pr-4 transition-colors hover:bg-muted/60"
    >
      {/* Faixa de severidade só em quem está vencido — largura fixa para as linhas alinharem. */}
      <span
        aria-hidden="true"
        className={`w-[3px] self-stretch rounded-r ${hot ? "bg-destructive" : "bg-transparent"}`}
      />
      <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-muted text-[11px] font-semibold text-muted-foreground">
        {initials(row.name)}
      </span>
      <span className="min-w-[130px] shrink-0 text-sm font-semibold">{row.name}</span>
      <span className="flex flex-wrap gap-1.5">
        {signals.map((s) => (
          <Chip key={s.label} tone={s.tone}>
            {s.label}
          </Chip>
        ))}
      </span>
      <span className="ml-auto shrink-0 whitespace-nowrap text-xs font-medium text-muted-foreground">
        phase {row.current_phase} · {amName}
      </span>
    </Link>
  );
}
