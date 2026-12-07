import { createFileRoute, Link } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { ChevronDown, ChevronRight } from "lucide-react";
import { Chip } from "@/components/app/chip";
import { PageHeader } from "@/components/app/page-band";
import { QueryFeedback } from "@/components/app/query-feedback";
import { StatGrid } from "@/components/app/stat-card";
import { SummaryCard } from "@/components/app/summary-card";
import { Input } from "@/components/ui/input";
import { requireCapabilityAccess } from "@/features/management/authorization";
import { canAccess } from "@/features/management/access-control";
import { useAccountManagers, useCurrentProfile } from "@/features/management/queries";
import {
  type ClientStatusDefinition,
  useClientStatuses,
} from "@/features/portfolio/client-statuses";
import { useAmOperationOverview, useClientOverview } from "@/features/portfolio/queries";
import { operationalStage } from "@/features/operations/model/account-operation";
import { amDisplayName, onlyActive, type AmOperationRow } from "@/lib/am";
import type { ClientOverviewRow } from "@/features/portfolio/client-overview";
import { formatCurrency } from "@/lib/format";

export const Route = createFileRoute("/_authenticated/team-performance")({
  head: () => ({
    meta: [
      { title: "Team performance | Media Buying Hub" },
      {
        name: "description",
        content: "Manager view of Media Buyer portfolios, performance and operational risk.",
      },
    ],
  }),
  beforeLoad: requireCapabilityAccess("reports.team"),
  component: TeamPerformancePage,
});

type IssueFilter = "" | "not-approved";

type TeamPerformanceRow = AmOperationRow & { name: string };

function cpl(spend: number, leads: number) {
  return leads > 0 ? spend / leads : null;
}

function TeamPerformancePage() {
  const overviewQuery = useAmOperationOverview();
  const risksQuery = useClientOverview();
  const accountManagersQuery = useAccountManagers();
  const clientStatusesQuery = useClientStatuses();
  const { data: profile } = useCurrentProfile();
  // A Media Buyer sees only their own portfolio. RLS already scopes the data; this
  // keeps the page to their row even if a view returns more.
  const seesEveryone = canAccess(profile?.role, "reports.team_all");
  const ownId = profile?.id ?? null;
  const [search, setSearch] = useState("");
  const [issue, setIssue] = useState<IssueFilter>("");
  const [expandedAmId, setExpandedAmId] = useState<string | null>(null);

  // Inactive accounts are left out of every team indicator and client breakdown.
  const risks = useMemo(
    () =>
      onlyActive(risksQuery.data ?? []).filter(
        (client) => seesEveryone || client.assigned_am_id === ownId,
      ),
    [risksQuery.data, seesEveryone, ownId],
  );
  const accountManagerMap = useMemo(
    () => new Map((accountManagersQuery.data ?? []).map((profile) => [profile.id, profile])),
    [accountManagersQuery.data],
  );

  const rows = useMemo<TeamPerformanceRow[]>(() => {
    return (overviewQuery.data ?? [])
      .filter((row) => seesEveryone || row.am_id === ownId)
      .map((row) => ({
        ...row,
        name: row.am_id ? amDisplayName(accountManagerMap.get(row.am_id)) : "Unassigned portfolio",
      }))
      .filter((row) => !search || row.name.toLowerCase().includes(search.toLowerCase()))
      .filter((row) => {
        if (issue === "not-approved") return row.assets_not_approved > 0;
        return true;
      })
      .sort(
        (first, second) =>
          second.assets_not_approved - first.assets_not_approved ||
          second.clients - first.clients ||
          first.name.localeCompare(second.name),
      );
  }, [accountManagerMap, issue, overviewQuery.data, search, seesEveryone, ownId]);

  const totals = useMemo(() => {
    return rows.reduce(
      (total, row) => ({
        clients: total.clients + row.clients,
        live: total.live + row.clients_live,
        spend: total.spend + Number(row.spend || 0),
        leads: total.leads + Number(row.leads || 0),
        booked: total.booked + Number(row.booked_calls || 0),
        notApproved: total.notApproved + row.assets_not_approved,
      }),
      { clients: 0, live: 0, spend: 0, leads: 0, booked: 0, notApproved: 0 },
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
    <div className="space-y-6">
      <PageHeader
        eyebrow="Reports"
        title="By Media Buyer"
        description="Current portfolio snapshot. Spend, leads and booked calls are month to date."
        actions={
          seesEveryone ? <Chip tone="bg-primary-soft text-primary">Manager view</Chip> : undefined
        }
      />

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
          <StatGrid count={5}>
            <SummaryCard label="Portfolio clients" value={String(totals.clients)} />
            <SummaryCard label="Live clients" value={String(totals.live)} />
            <SummaryCard label="Reported spend" value={formatCurrency(totals.spend, "USD")} />
            <SummaryCard
              label="Blended CPL"
              value={formatCurrency(cpl(totals.spend, totals.leads), "USD")}
              hint={`${totals.leads} leads · ${totals.booked} booked calls`}
            />
            <SummaryCard label="Assets not approved" value={String(totals.notApproved)} />
          </StatGrid>

          <div className="flex flex-wrap items-center gap-2">
            <Input
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Search Media Buyer"
              aria-label="Search Media Buyer"
              className="h-8 w-full rounded-lg bg-fill shadow-none sm:w-64 dark:bg-fill"
            />
            <select
              value={issue}
              onChange={(event) => setIssue(event.target.value as IssueFilter)}
              aria-label="Filter Media Buyers"
              className="h-8 cursor-pointer rounded-lg bg-card px-2.5 text-[13px] font-medium shadow-control focus-visible:ring-[3px] focus-visible:ring-ring focus-visible:outline-none dark:bg-elevated"
            >
              <option value="">All Media Buyers</option>
              <option value="not-approved">With assets not approved</option>
            </select>
            {(search || issue) && (
              <button
                type="button"
                onClick={() => {
                  setSearch("");
                  setIssue("");
                }}
                className="text-xs text-muted-foreground hover:text-foreground hover:underline"
              >
                Clear filters
              </button>
            )}
          </div>

          <div className="overflow-x-auto rounded-xl bg-card shadow-card">
            <table className="w-full min-w-[760px] text-sm">
              <thead className="border-b border-separator bg-sunk text-left text-xs text-muted-foreground">
                <tr>
                  <th className="h-9 w-8 px-3" />
                  <th className="h-9 px-3 font-semibold">Media Buyer</th>
                  <th className="h-9 px-3 font-semibold">Clients</th>
                  <th className="h-9 px-3 font-semibold">Live</th>
                  <th className="h-9 px-3 font-semibold">Spend</th>
                  <th className="h-9 px-3 font-semibold">CPL</th>
                  <th className="h-9 px-3 font-semibold">Booked</th>
                  <th className="h-9 px-3 font-semibold">Not approved</th>
                </tr>
              </thead>
              <tbody>
                {rows.length === 0 && (
                  <tr>
                    <td colSpan={8} className="px-3 py-8 text-center text-muted-foreground">
                      No Media Buyers match these filters.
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
            Spend, leads and booked calls are month to date. Each day counts once: when reports
            overlap, the most specific one wins.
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
  clients: ClientOverviewRow[];
  clientStatuses: ClientStatusDefinition[];
  expanded: boolean;
  onToggle: () => void;
}) {
  return (
    <>
      <tr className="border-b border-separator transition-colors last:border-0 hover:bg-muted/40">
        <td className="px-3 py-2.5">
          <button
            type="button"
            onClick={onToggle}
            aria-label={expanded ? `Collapse ${row.name}` : `Expand ${row.name}`}
            className="rounded p-1 text-muted-foreground hover:bg-accent hover:text-foreground"
          >
            {expanded ? <ChevronDown className="size-4" /> : <ChevronRight className="size-4" />}
          </button>
        </td>
        <td className="px-3 py-2.5 font-medium">{row.name}</td>
        <Metric value={row.clients} />
        <Metric value={row.clients_live} />
        <td className="px-3 py-2.5 tabular-nums text-muted-foreground">
          {formatCurrency(row.spend, "USD")}
        </td>
        <td className="px-3 py-2.5 tabular-nums font-medium">
          {formatCurrency(cpl(Number(row.spend), Number(row.leads)), "USD")}
        </td>
        <Metric value={Number(row.booked_calls)} />
        <Metric value={row.assets_not_approved} alert={row.assets_not_approved > 0} />
      </tr>
      {expanded && (
        <tr className="border-b border-separator">
          <td colSpan={8} className="px-3 py-2.5">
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
      className={`px-3 py-2.5 tabular-nums ${alert ? "font-semibold text-destructive" : "text-muted-foreground"}`}
    >
      {value}
    </td>
  );
}

function ClientBreakdown({
  clients,
  clientStatuses,
}: {
  clients: ClientOverviewRow[];
  clientStatuses: ClientStatusDefinition[];
}) {
  if (clients.length === 0) {
    return <p className="text-xs text-muted-foreground">No clients in this portfolio.</p>;
  }

  return (
    <div className="overflow-x-auto rounded-lg bg-sunk">
      <table className="w-full min-w-[560px] text-sm">
        <thead className="border-b border-separator text-left text-muted-foreground">
          <tr>
            <th className="h-9 px-3 font-semibold">Client</th>
            <th className="h-9 px-3 font-semibold">Stage</th>
            <th className="h-9 px-3 font-semibold">Assets</th>
            <th className="h-9 px-3 font-semibold">CPL (MTD)</th>
          </tr>
        </thead>
        <tbody>
          {clients
            .slice()
            .sort(
              (first, second) =>
                second.risk_score - first.risk_score || first.name.localeCompare(second.name),
            )
            .map((client) => (
              <tr key={client.client_id} className="border-b border-separator last:border-0">
                <td className="px-3 py-2.5">
                  <Link
                    to="/clients/$clientId"
                    params={{ clientId: client.client_id }}
                    className="font-medium hover:text-primary hover:underline"
                  >
                    {client.name}
                  </Link>
                </td>
                <td className="px-3 py-2.5 text-muted-foreground">{operationalStage(client)}</td>
                <td className="px-3 py-2.5 tabular-nums text-muted-foreground">
                  {client.assets_done}/{client.assets_total}
                </td>
                <td className="px-3 py-2.5 tabular-nums text-muted-foreground">
                  {formatCurrency(client.mtd_cpl, "USD")}
                </td>
              </tr>
            ))}
        </tbody>
      </table>
    </div>
  );
}
