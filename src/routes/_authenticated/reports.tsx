import { createFileRoute, Link } from "@tanstack/react-router";
import { BarChart3, SearchX } from "lucide-react";
import { useMemo, useState } from "react";
import { useClientsData } from "@/features/portfolio/queries";
import { usePerformanceByClient } from "@/features/media-buying/queries";
import { ManagementDashboard } from "@/features/media-buying/components/management-dashboard";
import {
  formatMetricValue,
  formatRangeLabel,
  metricInfo,
} from "@/features/media-buying/period-display";
import { parsePeriodSearch, type PeriodSearch } from "@/features/media-buying/period-search";
import {
  hasPeriodData,
  type ClientPerformance,
  type MetricKey,
} from "@/features/media-buying/performance-model";
import { SOURCE_LABEL, periodSource, updatedAgoText } from "@/features/media-buying/meta-model";
import { SyncAllMeta } from "@/features/media-buying/components/sync-all-meta";
import { useMetaPeriod } from "@/features/media-buying/meta-queries";
import { requireCapabilityAccess } from "@/features/management/authorization";
import { EmptyState } from "@/components/app/empty-state";
import { MetricDelta } from "@/components/app/metric-delta";
import { PageHeader, SectionTitle } from "@/components/app/page-band";
import { PeriodControls } from "@/components/app/period-controls";
import { compareLabel, usePeriodState, type PeriodState } from "@/components/app/use-period-state";
import { QueryFeedback } from "@/components/app/query-feedback";
import { SortableTh } from "@/components/app/sortable-th";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/_authenticated/reports")({
  head: () => ({
    meta: [
      { title: "Reports | Media Buying Hub" },
      {
        name: "description",
        content:
          "Portfolio-wide results for any period: clients, ad spend, revenue, ROAS, sales and the sales funnel, with their change vs a comparison period, per client.",
      },
      { property: "og:title", content: "Reports | Media Buying Hub" },
      { property: "og:description", content: "Portfolio-wide Meta Ads performance." },
    ],
  }),
  beforeLoad: requireCapabilityAccess("reports.portfolio"),
  validateSearch: (search: Record<string, unknown>): PeriodSearch => parsePeriodSearch(search),
  component: ReportsPage,
});

type SortKey = "client" | "coverage" | "spend" | "leads" | "cpl" | "booked" | "revenue" | "roas";

/** Columns of the per-client table, in order. */
const TABLE_METRICS: Array<{ key: MetricKey; sort?: SortKey; delta?: boolean }> = [
  { key: "spend", sort: "spend", delta: true },
  { key: "clicks" },
  { key: "page_views" },
  { key: "leads", sort: "leads", delta: true },
  { key: "cpl", sort: "cpl", delta: true },
  { key: "booked_calls", sort: "booked", delta: true },
  { key: "cost_per_booking" },
  { key: "sales" },
  { key: "revenue", sort: "revenue", delta: true },
  { key: "roas", sort: "roas", delta: true },
];

const SHORT_LABEL: Partial<Record<MetricKey, string>> = {
  page_views: "Page views",
  cpl: "CPL",
  booked_calls: "Bookings",
  cost_per_booking: "Cost/booking",
};

/**
 * Period report: the same period controls and management dashboard block as
 * the Overview (management_dashboard), then one row per client from
 * performance_by_client.
 */
function ReportsPage() {
  const period = usePeriodState();
  const currentLabel = formatRangeLabel(period.range, period.currentYear);

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Reports"
        title="By client"
        description={`Meta Ads results for ${currentLabel}${
          period.compare ? `, compared with ${compareLabel(period)}` : ""
        }. Each day counts once: when reports overlap, the shortest one wins.`}
        actions={
          <>
            <SyncAllMeta range={period.range} />
            <PeriodControls state={period} />
          </>
        }
      />
      <ManagementDashboard period={period} />
      <ClientTable period={period} />
    </div>
  );
}

function ClientTable({ period }: { period: PeriodState }) {
  const { data: clients } = useClientsData();
  const query = usePerformanceByClient({
    range: period.range,
    compare: period.compare,
    ...period.filters,
    activeOnly: false,
  });
  const { data: metaByClient } = useMetaPeriod(period.range);
  const [onlyMissing, setOnlyMissing] = useState(false);
  const [search, setSearch] = useState("");
  const [sortKey, setSortKey] = useState<SortKey>("spend");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("desc");

  function toggleSort(key: SortKey) {
    if (sortKey === key) setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    else {
      setSortKey(key);
      setSortDir(key === "client" ? "asc" : "desc");
    }
  }

  const rows = useMemo(() => {
    const names = new Map(
      (clients ?? []).map(({ client }) => [
        client.id,
        { name: client.name, business: client.business },
      ]),
    );
    const term = search.trim().toLowerCase();
    const all = (query.data ?? []).map((performance) => ({
      performance,
      client: names.get(performance.client_id) ?? { name: "Unknown client", business: null },
    }));
    const filtered = all.filter(({ performance, client }) => {
      if (onlyMissing && hasPeriodData(performance.current)) return false;
      if (term && !`${client.name} ${client.business ?? ""}`.toLowerCase().includes(term))
        return false;
      return true;
    });
    const dir = sortDir === "asc" ? 1 : -1;
    const value = (performance: ClientPerformance) => {
      const c = performance.current;
      switch (sortKey) {
        case "coverage":
          return c.covered_days;
        case "spend":
          return c.spend ?? -1;
        case "leads":
          return c.leads ?? -1;
        case "cpl":
          return c.cpl ?? -1;
        case "booked":
          return c.booked_calls ?? -1;
        case "revenue":
          return c.revenue ?? -1;
        case "roas":
          return c.roas ?? -1;
        default:
          return 0;
      }
    };
    return [...filtered].sort((a, b) =>
      sortKey === "client"
        ? dir *
          (a.client.business || a.client.name).localeCompare(b.client.business || b.client.name)
        : dir * (value(a.performance) - value(b.performance)),
    );
  }, [clients, query.data, onlyMissing, search, sortKey, sortDir]);

  const columnCount = TABLE_METRICS.length + 2;

  return (
    <section aria-labelledby="reports-clients" className="space-y-3">
      <SectionTitle
        id="reports-clients"
        title="Clients"
        aside={
          <div className="flex flex-wrap items-center gap-2">
            <Input
              type="search"
              aria-label="Search clients"
              placeholder="Search by client or business"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="h-8 w-full rounded-lg bg-fill shadow-none sm:w-64 dark:bg-fill"
            />
            <label className="flex items-center gap-1.5 text-[13px] text-muted-foreground">
              <input
                type="checkbox"
                checked={onlyMissing}
                onChange={(e) => setOnlyMissing(e.target.checked)}
                className="size-4 accent-[var(--primary)]"
              />
              Only clients without data
            </label>
          </div>
        }
      />

      <div className="relative overflow-x-auto rounded-xl bg-card shadow-card">
        <table className={cn("w-full min-w-[1080px] text-sm", query.isFetching && "opacity-70")}>
          <thead className="border-b border-separator bg-sunk text-left">
            <tr>
              <SortableTh
                label="Client"
                sortKey="client"
                currentKey={sortKey}
                dir={sortDir}
                onSort={toggleSort}
              />
              <SortableTh
                label="Coverage"
                sortKey="coverage"
                currentKey={sortKey}
                dir={sortDir}
                onSort={toggleSort}
              />
              {TABLE_METRICS.map((column) => {
                const label = SHORT_LABEL[column.key] ?? metricInfo(column.key).label;
                return column.sort ? (
                  <SortableTh
                    key={column.key}
                    label={label}
                    sortKey={column.sort}
                    currentKey={sortKey}
                    dir={sortDir}
                    onSort={toggleSort}
                  />
                ) : (
                  <th key={column.key} className="h-9 px-3 text-xs font-semibold whitespace-nowrap">
                    {label}
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {query.isPending && (
              <tr>
                <td colSpan={columnCount} className="px-4 py-6">
                  <QueryFeedback
                    error={false}
                    loadingLabel="Loading clients..."
                    errorLabel=""
                    onRetry={() => undefined}
                  />
                </td>
              </tr>
            )}
            {query.isError && (
              <tr>
                <td colSpan={columnCount} className="px-4 py-6">
                  <QueryFeedback
                    error
                    loadingLabel=""
                    errorLabel="Couldn't load the per-client totals."
                    onRetry={() => void query.refetch()}
                    retrying={query.isFetching}
                  />
                </td>
              </tr>
            )}
            {query.isSuccess && rows.length === 0 && (
              <tr>
                <td colSpan={columnCount}>
                  {(query.data ?? []).length === 0 ? (
                    <EmptyState
                      compact
                      icon={BarChart3}
                      title="No clients in scope"
                      description="Change the Partner or Niche filter."
                    />
                  ) : (
                    <EmptyState
                      compact
                      icon={SearchX}
                      title="No clients match"
                      description="Change the search or clear the checkbox."
                    />
                  )}
                </td>
              </tr>
            )}
            {rows.map(({ performance, client }) => {
              const current = performance.current;
              const previous = performance.previous;
              const reported = hasPeriodData(current);
              const meta = metaByClient?.get(performance.client_id);
              const showSource = reported && metaByClient && !query.isPlaceholderData;
              return (
                <tr
                  key={performance.client_id}
                  className="border-b border-separator transition-colors last:border-0 hover:bg-muted/40"
                >
                  <td className="px-3 py-2.5">
                    <Link
                      to="/clients/$clientId"
                      params={{ clientId: performance.client_id }}
                      search={{ section: "results" }}
                      className="font-semibold hover:underline"
                    >
                      {client.business || client.name}
                    </Link>
                    {client.business && (
                      <span className="block text-[11px] text-muted-foreground">{client.name}</span>
                    )}
                  </td>
                  <td className="px-3 py-2.5 whitespace-nowrap text-muted-foreground tabular-nums">
                    {reported ? (
                      <span className={cn(current.isPartial && "font-medium text-warning")}>
                        {current.covered_days}/{current.days} days
                      </span>
                    ) : (
                      "No data"
                    )}
                    {showSource && (
                      <span className="block text-[11px] text-muted-foreground">
                        <span className="sr-only">Source: </span>
                        {[
                          SOURCE_LABEL[
                            periodSource({
                              metaDays: meta?.metaDays ?? 0,
                              coveredDays: current.covered_days,
                              reportCount: current.report_count,
                            })
                          ],
                          meta && updatedAgoText(meta.lastSuccessAt),
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                      </span>
                    )}
                  </td>
                  {TABLE_METRICS.map((column) => {
                    const info = metricInfo(column.key);
                    return (
                      <td key={column.key} className="px-3 py-2.5 whitespace-nowrap tabular-nums">
                        <span className={cn(!reported && "text-muted-foreground")}>
                          {formatMetricValue(current[column.key], info.format)}
                        </span>
                        {column.delta && period.compare && reported && (
                          <MetricDelta
                            className="block text-[11px]"
                            current={current[column.key]}
                            previous={previous ? previous[column.key] : null}
                            format={info.format}
                            better={info.better}
                          />
                        )}
                      </td>
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}
