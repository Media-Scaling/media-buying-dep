import { createFileRoute, Link } from "@tanstack/react-router";
import { BarChart3, SearchX } from "lucide-react";
import { useMemo, useState } from "react";
import { useClientsData } from "@/features/portfolio/queries";
import { usePerformanceByClient, usePerformanceSummary } from "@/features/media-buying/queries";
import {
  formatMetricValue,
  formatRangeLabel,
  metricInfo,
} from "@/features/media-buying/period-display";
import { parsePeriodSearch, type PeriodSearch } from "@/features/media-buying/period-search";
import type { ClientPerformance, MetricKey } from "@/features/media-buying/performance-model";
import { requireCapabilityAccess } from "@/features/management/authorization";
import { CoverageNote } from "@/components/app/coverage-note";
import { EmptyState } from "@/components/app/empty-state";
import { MetricDelta } from "@/components/app/metric-delta";
import { PageHeader } from "@/components/app/page-band";
import { PeriodControls } from "@/components/app/period-controls";
import { compareLabel, usePeriodState, type PeriodState } from "@/components/app/use-period-state";
import { QueryFeedback } from "@/components/app/query-feedback";
import { SortableTh } from "@/components/app/sortable-th";
import { StatCard, StatGrid } from "@/components/app/stat-card";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/_authenticated/reports")({
  head: () => ({
    meta: [
      { title: "Reports | Media Buying Hub" },
      {
        name: "description",
        content:
          "Portfolio-wide Meta Ads performance for any period: spend, leads, bookings, sales, revenue and their change vs a comparison period, per client.",
      },
      { property: "og:title", content: "Reports | Media Buying Hub" },
      { property: "og:description", content: "Portfolio-wide Meta Ads performance." },
    ],
  }),
  beforeLoad: requireCapabilityAccess("reports.portfolio"),
  validateSearch: (search: Record<string, unknown>): PeriodSearch => parsePeriodSearch(search),
  component: ReportsPage,
});

const SUMMARY_CARDS: MetricKey[] = ["spend", "leads", "cpl", "booked_calls", "roas"];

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
 * Minimal period report: the same period controls as the Overview, portfolio
 * totals with their change, and one row per client from performance_by_client.
 */
function ReportsPage() {
  const period = usePeriodState();
  const currentLabel = formatRangeLabel(period.range, period.currentYear);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Reports"
        section="reports"
        description={`Meta Ads results for ${currentLabel}${
          period.compare ? `, compared with ${compareLabel(period)}` : ""
        }. Reports that span several days count pro rata for the days inside the period.`}
        actions={<PeriodControls state={period} />}
      />
      <SummarySection period={period} />
      <ClientTable period={period} />
    </div>
  );
}

function SummarySection({ period }: { period: PeriodState }) {
  const summary = usePerformanceSummary({
    range: period.range,
    compare: period.compare,
    ...period.filters,
    activeOnly: false,
  });

  if (summary.isPending)
    return (
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5" aria-busy="true">
        {SUMMARY_CARDS.map((key) => (
          <div key={key} className="h-[128px] animate-pulse rounded-xl bg-card shadow-card" />
        ))}
      </div>
    );
  if (summary.isError || !summary.data)
    return (
      <QueryFeedback
        error
        loadingLabel=""
        errorLabel="Couldn't load the period totals."
        onRetry={() => void summary.refetch()}
        retrying={summary.isFetching}
      />
    );

  const { current, previous } = summary.data;
  const versus = period.compare ? compareLabel(period) : null;
  return (
    <section aria-label="Period totals" className="space-y-2">
      <StatGrid count={SUMMARY_CARDS.length}>
        {SUMMARY_CARDS.map((key) => {
          const info = metricInfo(key);
          return (
            <StatCard
              key={key}
              label={info.label}
              value={formatMetricValue(current[key], info.format)}
              footer={
                versus ? (
                  <>
                    <MetricDelta
                      current={current[key]}
                      previous={previous ? previous[key] : null}
                      format={info.format}
                      better={info.better}
                    />
                    <span className="text-muted-foreground">vs {versus}</span>
                  </>
                ) : undefined
              }
            />
          );
        })}
      </StatGrid>
      {current.coverage.isEmpty ? (
        <p className="px-1 text-xs text-muted-foreground">No reports in this period yet.</p>
      ) : (
        <div className="px-1">
          <CoverageNote totals={current} />
        </div>
      )}
    </section>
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
      if (onlyMissing && performance.current.report_count > 0) return false;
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
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2
          id="reports-clients"
          className="text-[19px] leading-tight font-bold tracking-[-0.015em] sm:text-[22px]"
        >
          By client
        </h2>
        <div className="flex flex-wrap items-center gap-3">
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
            Only clients without a report
          </label>
        </div>
      </div>

      <div className="overflow-x-auto rounded-xl bg-card shadow-card">
        <table className={cn("w-full min-w-[1080px] text-sm", query.isFetching && "opacity-70")}>
          <thead className="border-b border-border text-left">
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
                  <th
                    key={column.key}
                    className="px-3 py-2.5 text-xs font-semibold whitespace-nowrap"
                  >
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
              const reported = current.report_count > 0;
              return (
                <tr
                  key={performance.client_id}
                  className="border-b border-border last:border-0 hover:bg-muted/40"
                >
                  <td className="px-3 py-2.5">
                    <Link
                      to="/clients/$clientId"
                      params={{ clientId: performance.client_id }}
                      search={{ section: "performance" }}
                      className="font-semibold hover:underline"
                    >
                      {client.business || client.name}
                    </Link>
                    {client.business && (
                      <span className="block text-[11px] text-muted-foreground">{client.name}</span>
                    )}
                  </td>
                  <td className="px-3 py-2.5 text-xs whitespace-nowrap text-muted-foreground tabular-nums">
                    {reported ? (
                      <span className={cn(current.isPartial && "font-medium text-warning")}>
                        {current.covered_days}/{current.days} days
                      </span>
                    ) : (
                      "No report"
                    )}
                  </td>
                  {TABLE_METRICS.map((column) => {
                    const info = metricInfo(column.key);
                    return (
                      <td
                        key={column.key}
                        className="px-3 py-2.5 text-xs whitespace-nowrap tabular-nums"
                      >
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
