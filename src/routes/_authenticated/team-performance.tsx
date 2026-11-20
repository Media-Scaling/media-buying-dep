import { createFileRoute, Link } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { ChevronDown, ChevronRight } from "lucide-react";
import { Chip } from "@/components/app/chip";
import { QueryFeedback } from "@/components/app/query-feedback";
import { SummaryCard } from "@/components/app/summary-card";
import { Input } from "@/components/ui/input";
import { requireCapabilityAccess } from "@/features/management/authorization";
import { useAccountManagers } from "@/features/management/queries";
import {
  clientStatusFor,
  type ClientStatusDefinition,
  useClientStatuses,
} from "@/features/portfolio/client-statuses";
import { useAmOperationOverview, useClientRiskOverview } from "@/features/portfolio/queries";
import { operationStageFor } from "@/features/operations/model/account-operation";
import {
  amDisplayName,
  blendedRoas,
  onlyActive,
  type AmOperationRow,
  type ClientRiskRow,
} from "@/lib/am";
import { formatCurrency, formatDate, formatRoasValue } from "@/lib/format";

export const Route = createFileRoute("/_authenticated/team-performance")({
  head: () => ({
    meta: [
      { title: "Team performance | Media Buying Hub" },
      {
        name: "description",
        content: "Manager view of account-manager portfolios, performance and operational risk.",
      },
    ],
  }),
  beforeLoad: requireCapabilityAccess("reports.team"),
  component: TeamPerformancePage,
});

type AttentionFilter = "" | "overdue" | "no-report" | "below-roas" | "stale";

type TeamPerformanceRow = AmOperationRow & {
  name: string;
  overdueActions: number;
};

function TeamPerformancePage() {
  const overviewQuery = useAmOperationOverview();
  const risksQuery = useClientRiskOverview();
  const accountManagersQuery = useAccountManagers();
  const clientStatusesQuery = useClientStatuses();
  const [search, setSearch] = useState("");
  const [attention, setAttention] = useState<AttentionFilter>("");
  const [expandedAmId, setExpandedAmId] = useState<string | null>(null);

  // Inactive accounts are left out of every team indicator and client breakdown.
  const risks = useMemo(() => onlyActive(risksQuery.data ?? []), [risksQuery.data]);
  const accountManagerMap = useMemo(
    () => new Map((accountManagersQuery.data ?? []).map((profile) => [profile.id, profile])),
    [accountManagersQuery.data],
  );

  const overdueActionsByAm = useMemo(() => {
    const map = new Map<string, number>();
    for (const client of risks) {
      if (!client.action_overdue) continue;
      const key = client.assigned_am_id ?? "unassigned";
      map.set(key, (map.get(key) ?? 0) + 1);
    }
    return map;
  }, [risks]);

  const rows = useMemo<TeamPerformanceRow[]>(() => {
    return (overviewQuery.data ?? [])
      .map((row) => ({
        ...row,
        name: row.am_id ? amDisplayName(accountManagerMap.get(row.am_id)) : "Unassigned portfolio",
        overdueActions: overdueActionsByAm.get(row.am_id ?? "unassigned") ?? 0,
      }))
      .filter((row) => !search || row.name.toLowerCase().includes(search.toLowerCase()))
      .filter((row) => {
        if (attention === "overdue") return row.overdue_slots > 0 || row.overdueActions > 0;
        if (attention === "no-report") return row.clients_no_report > 0;
        if (attention === "below-roas") return row.clients_below_roas > 0;
        if (attention === "stale") return row.clients_stale > 0;
        return true;
      })
      .sort(
        (first, second) =>
          second.overdue_slots +
            second.overdueActions -
            (first.overdue_slots + first.overdueActions) ||
          second.clients - first.clients ||
          first.name.localeCompare(second.name),
      );
  }, [accountManagerMap, attention, overviewQuery.data, overdueActionsByAm, search]);

  const totals = useMemo(() => {
    return rows.reduce(
      (total, row) => ({
        clients: total.clients + row.clients,
        live: total.live + row.clients_live,
        spend: total.spend + Number(row.spend || 0),
        revenue: total.revenue + Number(row.revenue_est || 0),
        noReport: total.noReport + row.clients_no_report,
        overdue: total.overdue + row.overdue_slots + row.overdueActions,
      }),
      { clients: 0, live: 0, spend: 0, revenue: 0, noReport: 0, overdue: 0 },
    );
  }, [rows]);

  const isPending =
    overviewQuery.isPending ||
    risksQuery.isPending ||
    accountManagersQuery.isPending ||
    clientStatusesQuery.isPending;
  const isError =
    overviewQuery.isError ||
    risksQuery.isError ||
    accountManagersQuery.isError ||
    clientStatusesQuery.isError;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight">Team performance</h1>
          <p className="text-sm text-muted-foreground">
            Current portfolio snapshot. Spend and ROAS are month to date.
          </p>
        </div>
        <Chip tone="bg-primary-soft text-primary">Manager view</Chip>
      </div>

      {(isPending || isError) && (
        <QueryFeedback
          error={isError}
          loadingLabel="Loading team performance..."
          errorLabel="Couldn't load the team performance snapshot."
          onRetry={() => {
            void overviewQuery.refetch();
            void risksQuery.refetch();
            void accountManagersQuery.refetch();
            void clientStatusesQuery.refetch();
          }}
          retrying={
            overviewQuery.isFetching ||
            risksQuery.isFetching ||
            accountManagersQuery.isFetching ||
            clientStatusesQuery.isFetching
          }
        />
      )}

      {!isPending && !isError && (
        <>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-6">
            <SummaryCard label="Portfolio clients" value={String(totals.clients)} />
            <SummaryCard label="Live clients" value={String(totals.live)} />
            <SummaryCard label="Reported spend" value={formatCurrency(totals.spend, "USD")} />
            <SummaryCard
              label="Weighted ROAS"
              value={formatRoasValue(blendedRoas(totals.revenue, totals.spend))}
              hint="revenue ÷ spend, month to date"
            />
            <SummaryCard label="No report this month" value={String(totals.noReport)} />
            <SummaryCard
              label="Overdue workload"
              value={String(totals.overdue)}
              hint="test slots + next actions"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Input
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Search account manager"
              className="h-9 w-64"
            />
            <select
              value={attention}
              onChange={(event) => setAttention(event.target.value as AttentionFilter)}
              className="h-9 rounded-md border border-input bg-background px-2 text-sm"
            >
              <option value="">Attention: all</option>
              <option value="overdue">Overdue workload</option>
              <option value="no-report">Clients without report</option>
              <option value="below-roas">Clients below ROAS target</option>
              <option value="stale">Stalled clients</option>
            </select>
            {(search || attention) && (
              <button
                type="button"
                onClick={() => {
                  setSearch("");
                  setAttention("");
                }}
                className="text-xs text-muted-foreground hover:text-foreground hover:underline"
              >
                Clear filters
              </button>
            )}
          </div>

          <div className="overflow-x-auto rounded-xl border border-border bg-card">
            <table className="w-full text-sm">
              <thead className="border-b border-border bg-muted/50 text-left text-xs uppercase tracking-wide text-muted-foreground">
                <tr>
                  <th className="w-8 px-3 py-2" />
                  <th className="px-3 py-2 font-medium">Account manager</th>
                  <th className="px-3 py-2 font-medium">Clients</th>
                  <th className="px-3 py-2 font-medium">Live</th>
                  <th className="px-3 py-2 font-medium">Spend</th>
                  <th className="px-3 py-2 font-medium">ROAS</th>
                  <th className="px-3 py-2 font-medium">Launched</th>
                  <th className="px-3 py-2 font-medium">Overdue slots</th>
                  <th className="px-3 py-2 font-medium">Overdue actions</th>
                  <th className="px-3 py-2 font-medium">Below target</th>
                  <th className="px-3 py-2 font-medium">No report</th>
                </tr>
              </thead>
              <tbody>
                {rows.length === 0 && (
                  <tr>
                    <td colSpan={11} className="px-3 py-8 text-center text-muted-foreground">
                      No account managers match these filters.
                    </td>
                  </tr>
                )}
                {rows.map((row) => {
                  const rowKey = row.am_id ?? "unassigned";
                  const expanded = expandedAmId === rowKey;
                  const clientRows = risks.filter(
                    (client) => (client.assigned_am_id ?? "unassigned") === rowKey,
                  );
                  return (
                    <TeamRow
                      key={rowKey}
                      row={row}
                      clients={clientRows}
                      clientStatuses={clientStatusesQuery.data ?? []}
                      expanded={expanded}
                      onToggle={() => setExpandedAmId(expanded ? null : rowKey)}
                    />
                  );
                })}
              </tbody>
            </table>
          </div>

          <p className="text-xs text-muted-foreground">
            Spend and ROAS are month to date. Each day counts once: when reports overlap, the most
            specific one wins. Channel comparisons will become available when channel-level
            reporting is enabled.
          </p>
        </>
      )}
    </div>
  );
}

function TeamRow({
  row,
  clients,
  clientStatuses,
  expanded,
  onToggle,
}: {
  row: TeamPerformanceRow;
  clients: ClientRiskRow[];
  clientStatuses: ClientStatusDefinition[];
  expanded: boolean;
  onToggle: () => void;
}) {
  return (
    <>
      <tr className="border-b border-border last:border-0 hover:bg-muted/30">
        <td className="px-3 py-3">
          <button
            type="button"
            onClick={onToggle}
            aria-label={expanded ? `Collapse ${row.name}` : `Expand ${row.name}`}
            className="rounded p-1 text-muted-foreground hover:bg-accent hover:text-foreground"
          >
            {expanded ? <ChevronDown className="size-4" /> : <ChevronRight className="size-4" />}
          </button>
        </td>
        <td className="px-3 py-3 font-medium">{row.name}</td>
        <Metric value={row.clients} />
        <Metric value={row.clients_live} />
        <td className="px-3 py-3 tabular-nums text-muted-foreground">
          {formatCurrency(row.spend, "USD")}
        </td>
        <td className="px-3 py-3 tabular-nums font-medium">
          {formatRoasValue(blendedRoas(row.revenue_est, row.spend))}
        </td>
        <Metric value={row.fully_launched} />
        <Metric value={row.overdue_slots} alert={row.overdue_slots > 0} />
        <Metric value={row.overdueActions} alert={row.overdueActions > 0} />
        <Metric value={row.clients_below_roas} alert={row.clients_below_roas > 0} />
        <Metric value={row.clients_no_report} alert={row.clients_no_report > 0} />
      </tr>
      {expanded && (
        <tr className="border-b border-border bg-muted/20">
          <td colSpan={11} className="px-5 py-4">
            <ClientBreakdown clients={clients} clientStatuses={clientStatuses} />
          </td>
        </tr>
      )}
    </>
  );
}

function Metric({ value, alert = false }: { value: number; alert?: boolean }) {
  return (
    <td
      className={`px-3 py-3 tabular-nums ${alert ? "font-semibold text-destructive" : "text-muted-foreground"}`}
    >
      {value}
    </td>
  );
}

function ClientBreakdown({
  clients,
  clientStatuses,
}: {
  clients: ClientRiskRow[];
  clientStatuses: ClientStatusDefinition[];
}) {
  if (clients.length === 0) {
    return <p className="text-xs text-muted-foreground">No clients in this portfolio.</p>;
  }

  return (
    <div className="overflow-x-auto rounded-lg border border-border bg-card">
      <table className="w-full text-xs">
        <thead className="border-b border-border text-left uppercase tracking-wide text-muted-foreground">
          <tr>
            <th className="px-3 py-2 font-medium">Client</th>
            <th className="px-3 py-2 font-medium">Stage</th>
            <th className="px-3 py-2 font-medium">Next action</th>
            <th className="px-3 py-2 font-medium">Due</th>
            <th className="px-3 py-2 font-medium">Overdue slots</th>
            <th className="px-3 py-2 font-medium">ROAS (MTD)</th>
          </tr>
        </thead>
        <tbody>
          {clients
            .slice()
            .sort(
              (first, second) =>
                Number(Boolean(second.action_overdue)) - Number(Boolean(first.action_overdue)) ||
                second.overdue_slots - first.overdue_slots ||
                first.name.localeCompare(second.name),
            )
            .map((client) => (
              <tr key={client.client_id} className="border-b border-border last:border-0">
                <td className="px-3 py-2">
                  <Link
                    to="/clients/$clientId"
                    params={{ clientId: client.client_id }}
                    className="font-medium hover:text-primary hover:underline"
                  >
                    {client.name}
                  </Link>
                </td>
                <td className="px-3 py-2 text-muted-foreground">
                  {operationStageFor(
                    client,
                    clientStatusFor(clientStatuses, client.status_id, client.status)?.name,
                  )}
                </td>
                <td className="max-w-72 truncate px-3 py-2 text-muted-foreground">
                  {client.next_action || client.current_checklist_item || "—"}
                </td>
                <td
                  className={`px-3 py-2 tabular-nums ${client.action_overdue ? "font-semibold text-destructive" : "text-muted-foreground"}`}
                >
                  {formatDate(client.action_due_date)}
                </td>
                <Metric value={client.overdue_slots} alert={client.overdue_slots > 0} />
                <td className="px-3 py-2 tabular-nums text-muted-foreground">
                  {formatRoasValue(client.latest_roas)}
                </td>
              </tr>
            ))}
        </tbody>
      </table>
    </div>
  );
}
