import { createFileRoute, Link } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { useAccountManagers, useCurrentProfile } from "@/features/management/queries";
import { useAmOperationOverview, useClientRiskOverview } from "@/features/portfolio/queries";
import {
  clientStatusFor,
  clientStatusTone,
  useClientStatuses,
} from "@/features/portfolio/client-statuses";
import { Chip } from "@/components/app/chip";
import { Button } from "@/components/ui/button";
import {
  CLIENT_PHASES,
  DELIVERY_STAGE_COUNT,
  type ClientRiskRow,
  STALE_DAYS,
  amDisplayName,
  fmtMoney,
  isInactiveStatus,
  onlyActive,
  pct,
} from "@/lib/am";
import {
  compareOperationalRows,
  isLivePhase,
  needsOperationalAction,
  operationalStage,
  riskSignals,
} from "@/features/operations";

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
    const notApproved = rows.reduce((a, r) => a + r.assets_not_approved, 0);
    const waitingClient = rows.filter((r) => Boolean(r.missing_from_client?.trim())).length;
    const awaitingApproval = rows.reduce((a, r) => a + r.assets_sent, 0);
    const stale = rows.filter((r) => r.days_since_update >= STALE_DAYS).length;
    const noTests = rows.filter((r) => isLivePhase(r.phase) && r.ad_tests_live === 0).length;
    return {
      notApproved,
      waitingClient,
      awaitingApproval,
      stale,
      noTests,
      total: notApproved + waitingClient + stale,
      allClear: notApproved === 0 && waitingClient === 0 && stale === 0,
    };
  }, [rows]);

  const attention = useMemo(
    () => rows.filter(needsOperationalAction).sort(compareOperationalRows).slice(0, 6),
    [rows],
  );

  // Every active client lands in exactly one bar: its delivery stage (1-7) or Paused.
  const phases = useMemo(
    () =>
      CLIENT_PHASES.map((phase, index) => ({
        key: phase,
        label: phase === "Paused" ? phase : `${index + 1}. ${phase}`,
        count: rows.filter((row) => row.phase === phase).length,
      })),
    [rows],
  );

  const money = useMemo(() => {
    const live = rows.filter((row) => isLivePhase(row.phase));
    const withReport = live.filter((row) => row.latest_period !== null);
    const spend = withReport.reduce((a, r) => a + Number(r.latest_spend ?? 0), 0);
    const leads = withReport.reduce((a, r) => a + Number(r.latest_leads ?? 0), 0);
    const booked = withReport.reduce((a, r) => a + Number(r.latest_booked_calls ?? 0), 0);
    return {
      spend,
      leads,
      booked,
      cpl: leads > 0 ? spend / leads : null,
      costPerBooked: booked > 0 ? spend / booked : null,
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
        .filter(({ status }) => !isInactiveStatus(status.behavior))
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
                ? `${triage.noTests} live client${triage.noTests === 1 ? "" : "s"} with no ad test running.`
                : "The portfolio is on track."}
            </span>
          </div>
        ) : (
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <TriageStat
              to="/setup"
              kind="Rejected"
              value={triage.notApproved}
              label="Assets not approved"
              tone="critical"
            />
            <TriageStat
              to="/operation"
              kind="Waiting"
              value={triage.waitingClient}
              label="Clients with missing info"
              tone="warning"
            />
            <TriageStat
              to="/setup"
              kind="Waiting"
              value={triage.awaitingApproval}
              label="Assets sent, awaiting approval"
              tone="muted"
            />
            <TriageStat
              to="/clients"
              kind="Stalled"
              value={triage.stale}
              label={`No update in ${STALE_DAYS}+ days`}
              tone="warning"
            />
            <TriageStat
              to="/test-slots"
              kind="Idle"
              value={triage.noTests}
              label="Live, no ad test running"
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
          <h2 className="text-base font-bold tracking-[-0.022em]">Where the portfolio is</h2>
          <p className="mt-0.5 text-xs text-muted-foreground">
            Delivery stage of {rows.length} active client{rows.length === 1 ? "" : "s"} (
            {DELIVERY_STAGE_COUNT} stages plus Paused).
          </p>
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
                    style={{ width: `${pct(p.count, rows.length)}%` }}
                  />
                </div>
                <span className="w-6 shrink-0 text-right text-xs tabular-nums text-muted-foreground">
                  {p.count}
                </span>
              </div>
            ))}
          </div>
        </section>

        {/* ---------- money + mix ---------- */}
        <section className="space-y-4">
          <div className="rounded-xl border border-border bg-card p-5">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h2 className="text-base font-bold tracking-[-0.022em]">Media performance</h2>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  Month to date, clients in Go live, Optimize or Scale. Overlapping reports count
                  each day once.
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
                label="CPL"
                value={money.cpl === null ? "—" : fmtMoney(money.cpl)}
                hint={`${money.leads} leads`}
              />
              <Figure
                label="Cost per booked call"
                value={money.costPerBooked === null ? "—" : fmtMoney(money.costPerBooked)}
                hint={`${money.booked} booked calls`}
              />
              <Figure
                label="Report coverage"
                value={`${money.reported}/${money.live}`}
                hint="Live clients"
                tone={money.noReport > 0 ? "warning" : undefined}
              />
            </div>
            <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-border pt-4">
              <div>
                <p className="text-sm font-medium">
                  {money.live === 0
                    ? "No live clients in this view."
                    : money.noReport > 0
                      ? `${money.noReport} live client${money.noReport === 1 ? "" : "s"} without a report this month.`
                      : "All live clients have a report this month."}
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
              Live = stages 5-7 · Assets = approved of 9
            </p>
          </div>
          <div className="overflow-x-auto rounded-xl border border-border bg-card">
            <table className="w-full text-sm">
              <thead className="border-b border-border bg-muted/50 text-left text-xs uppercase tracking-wide text-muted-foreground">
                <tr>
                  <th className="px-3 py-2 font-medium">CP</th>
                  <th className="px-3 py-2 font-medium">Clients</th>
                  <th className="px-3 py-2 font-medium">Live</th>
                  <th className="px-3 py-2 font-medium">Assets</th>
                  <th className="px-3 py-2 font-medium">Not approved</th>
                  <th className="px-3 py-2 font-medium">Missing info</th>
                  <th className="px-3 py-2 font-medium">Stalled</th>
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
                      {r.clients_live}
                    </td>
                    <td className="px-3 py-2 tabular-nums text-muted-foreground">
                      {r.assets_done}/{r.assets_total}
                    </td>
                    <td
                      className={`px-3 py-2 tabular-nums ${r.assets_not_approved > 0 ? "font-medium text-destructive" : "text-muted-foreground"}`}
                    >
                      {r.assets_not_approved}
                    </td>
                    <td
                      className={`px-3 py-2 tabular-nums ${r.clients_missing_info > 0 ? "text-warning" : "text-muted-foreground"}`}
                    >
                      {r.clients_missing_info}
                    </td>
                    <td className="px-3 py-2 tabular-nums text-muted-foreground">
                      {r.clients_stale}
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
  const hot = row.assets_not_approved > 0;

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
        {operationalStage(row)} · {amName}
      </span>
    </Link>
  );
}
