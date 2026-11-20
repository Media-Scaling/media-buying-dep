import { createFileRoute, Link } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { useClientsData } from "@/features/portfolio/queries";
import { useMonthToDatePerformance } from "@/features/media-buying/queries";
import { formatReportPeriod } from "@/features/media-buying/report-form";
import { requireCapabilityAccess } from "@/features/management/authorization";
import { Chip } from "@/components/app/chip";
import { SortableTh } from "@/components/app/sortable-th";
import { SummaryCard } from "@/components/app/summary-card";
import {
  type ClientPerformanceMonthToDate,
  ROAS_TARGET,
  RoasFlag,
  isInactiveStatus,
  roasFlag,
  roasFlagLabel,
  roasFlagTone,
} from "@/lib/am";
import { formatCurrency, formatDecimal, formatPercentage, formatRoasValue } from "@/lib/format";

export const Route = createFileRoute("/_authenticated/reports")({
  head: () => ({
    meta: [
      { title: "Reports | Media Buying Hub" },
      {
        name: "description",
        content:
          "Portfolio-wide Meta Ads performance: month-to-date ROAS per client vs the 3x target, with trend.",
      },
      { property: "og:title", content: "Reports | Media Buying Hub" },
      {
        property: "og:description",
        content: "Portfolio-wide Meta Ads performance and ROAS target tracking.",
      },
    ],
  }),
  beforeLoad: requireCapabilityAccess("reports.portfolio"),
  component: ReportsPage,
});

type SortKey = "client" | "period" | "spend" | "roas";
const FLAG_ORDER: Record<RoasFlag | "none", number> = { below: 0, at: 1, above: 2, none: 3 };

function ReportsPage() {
  const { data: allClientsData, isLoading: clientsLoading } = useClientsData();
  // Inactive accounts are not worked actively: no totals or rows for them.
  const clientsData = useMemo(
    () => (allClientsData ?? []).filter(({ client }) => !isInactiveStatus(client.status)),
    [allClientsData],
  );
  const inactiveCount = (allClientsData?.length ?? 0) - clientsData.length;
  const { data: performanceData, isLoading: reportsLoading } = useMonthToDatePerformance();
  const [flagFilter, setFlagFilter] = useState("");
  const [search, setSearch] = useState("");
  const [sortKey, setSortKey] = useState<SortKey>("roas");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("asc");

  function toggleSort(key: SortKey) {
    if (sortKey === key) setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    else {
      setSortKey(key);
      setSortDir(key === "client" ? "asc" : "desc");
    }
  }

  const byClient = useMemo(() => {
    const map = new Map<string, ClientPerformanceMonthToDate>();
    for (const row of performanceData ?? []) {
      if (row.report_count > 0 || row.previous_spend !== null) map.set(row.client_id, row);
    }
    return map;
  }, [performanceData]);

  const monthWindow = performanceData?.[0] ?? null;

  const rows = useMemo(() => {
    const all = clientsData.map(({ client }) => {
      const performance = byClient.get(client.id) ?? null;
      const current = performance && performance.report_count > 0 ? performance : null;
      const flag = current ? roasFlag(current.roas) : null;
      return { client, performance, current, flag: flag ?? ("none" as const) };
    });
    const filtered = all.filter((r) => {
      if (flagFilter && r.flag !== flagFilter) return false;
      if (search && !r.client.name.toLowerCase().includes(search.toLowerCase())) return false;
      return true;
    });
    const dir = sortDir === "asc" ? 1 : -1;
    return [...filtered].sort((a, b) => {
      switch (sortKey) {
        case "client":
          return dir * a.client.name.localeCompare(b.client.name);
        case "period":
          return dir * ((a.current?.covered_days ?? -1) - (b.current?.covered_days ?? -1));
        case "spend":
          return dir * ((a.current?.spend ?? -1) - (b.current?.spend ?? -1));
        case "roas":
          return (
            dir *
            (FLAG_ORDER[a.flag] - FLAG_ORDER[b.flag] ||
              (a.current?.roas ?? -1) - (b.current?.roas ?? -1))
          );
        default:
          return 0;
      }
    });
  }, [clientsData, byClient, flagFilter, search, sortKey, sortDir]);

  const summary = useMemo(() => {
    const withData = clientsData
      .map(({ client }) => byClient.get(client.id) ?? null)
      .filter((r): r is ClientPerformanceMonthToDate => r !== null && r.report_count > 0);
    const below = withData.filter((r) => roasFlag(r.roas) === "below").length;
    const at = withData.filter((r) => roasFlag(r.roas) === "at").length;
    const above = withData.filter((r) => roasFlag(r.roas) === "above").length;
    return { total: clientsData.length, withData: withData.length, below, at, above };
  }, [clientsData, byClient]);

  const isLoading = clientsLoading || reportsLoading;

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-semibold tracking-tight">Reports</h1>
        <p className="text-sm text-muted-foreground">
          Month to date
          {monthWindow
            ? ` (${formatReportPeriod(monthWindow.window_start, monthWindow.window_end)})`
            : ""}{" "}
          per client, vs the {ROAS_TARGET}x ROAS target. Each day counts once: when reports overlap,
          the most specific one (shortest period) wins.
          {inactiveCount > 0 &&
            ` ${inactiveCount} inactive client${inactiveCount === 1 ? "" : "s"} not counted.`}
        </p>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <SummaryCard label="Reported this month" value={`${summary.withData}/${summary.total}`} />
        <SummaryCard label="Below target" value={String(summary.below)} />
        <SummaryCard label="At target" value={String(summary.at)} />
        <SummaryCard label="Above target" value={String(summary.above)} />
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <input
          placeholder="Search by client"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className="h-9 w-64 rounded-md border border-input bg-background px-3 text-sm"
        />
        <select
          value={flagFilter}
          onChange={(e) => setFlagFilter(e.target.value)}
          className="h-9 rounded-md border border-input bg-background px-2 text-sm"
        >
          <option value="">ROAS: all</option>
          <option value="below">Below target</option>
          <option value="at">At target</option>
          <option value="above">Above target</option>
          <option value="none">No report this month</option>
        </select>
      </div>

      <div className="overflow-x-auto rounded-lg border border-border bg-card">
        <table className="w-full text-sm">
          <thead className="border-b border-border bg-muted/50 text-left text-xs uppercase tracking-wide text-muted-foreground">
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
                sortKey="period"
                currentKey={sortKey}
                dir={sortDir}
                onSort={toggleSort}
              />
              <SortableTh
                label="Spend (USD)"
                sortKey="spend"
                currentKey={sortKey}
                dir={sortDir}
                onSort={toggleSort}
              />
              <th className="px-3 py-2 font-medium">Revenue (USD)</th>
              <th className="px-3 py-2 font-medium">CTR</th>
              <th className="px-3 py-2 font-medium">Connect</th>
              <th className="px-3 py-2 font-medium">ATC</th>
              <th className="px-3 py-2 font-medium">IC</th>
              <th className="px-3 py-2 font-medium">Purchases</th>
              <SortableTh
                label="ROAS"
                sortKey="roas"
                currentKey={sortKey}
                dir={sortDir}
                onSort={toggleSort}
              />
              <th className="px-3 py-2 font-medium" title="ROAS change vs the same days last month">
                vs last month
              </th>
            </tr>
          </thead>
          <tbody>
            {isLoading && (
              <tr>
                <td colSpan={11} className="px-3 py-6 text-center text-muted-foreground">
                  Loading...
                </td>
              </tr>
            )}
            {!isLoading && !rows.length && (
              <tr>
                <td colSpan={11} className="px-3 py-6 text-center text-muted-foreground">
                  No clients found.
                </td>
              </tr>
            )}
            {rows.map(({ client, performance, current }) => {
              const flag = current ? roasFlag(current.roas) : null;
              const trend =
                current?.roas != null && performance?.previous_roas != null
                  ? current.roas - performance.previous_roas
                  : null;
              return (
                <tr
                  key={client.id}
                  className="border-b border-border last:border-0 hover:bg-muted/40"
                >
                  <td className="px-3 py-2">
                    <Link
                      to="/clients/$clientId"
                      params={{ clientId: client.id }}
                      className="font-medium hover:underline"
                    >
                      {client.name}
                    </Link>
                  </td>
                  <td className="px-3 py-2 text-xs text-muted-foreground">
                    {current?.covered_from && current.covered_to ? (
                      <>
                        {formatReportPeriod(current.covered_from, current.covered_to)}
                        <span className="block text-[11px]">
                          {current.covered_days} day{current.covered_days === 1 ? "" : "s"} ·{" "}
                          {current.report_count} report{current.report_count === 1 ? "" : "s"}
                        </span>
                      </>
                    ) : (
                      "No report this month"
                    )}
                  </td>
                  <td className="px-3 py-2 text-xs text-muted-foreground">
                    {formatCurrency(current?.spend, "USD")}
                  </td>
                  <td className="px-3 py-2 text-xs text-muted-foreground">
                    {formatCurrency(current?.revenue, "USD")}
                  </td>
                  <td className="px-3 py-2 text-xs text-muted-foreground">
                    {formatPercentage(current?.ctr)}
                  </td>
                  <td className="px-3 py-2 text-xs text-muted-foreground">
                    {formatPercentage(current?.connect_rate)}
                  </td>
                  <td className="px-3 py-2 text-xs text-muted-foreground">
                    {formatDecimal(current?.atc, { maximumFractionDigits: 1 })}
                  </td>
                  <td className="px-3 py-2 text-xs text-muted-foreground">
                    {formatDecimal(current?.ic, { maximumFractionDigits: 1 })}
                  </td>
                  <td className="px-3 py-2 text-xs text-muted-foreground">
                    {formatDecimal(current?.purchases, { maximumFractionDigits: 1 })}
                  </td>
                  <td className="px-3 py-2">
                    {flag ? (
                      <Chip tone={roasFlagTone[flag]}>
                        {formatRoasValue(current?.roas)} · {roasFlagLabel[flag]}
                      </Chip>
                    ) : (
                      <span className="text-xs text-muted-foreground">No data</span>
                    )}
                  </td>
                  <td className="px-3 py-2 text-xs tabular-nums text-muted-foreground">
                    {trend === null
                      ? "—"
                      : trend > 0
                        ? `▲ +${formatDecimal(trend, { minimumFractionDigits: 2 })}`
                        : trend < 0
                          ? `▼ ${formatDecimal(trend, { minimumFractionDigits: 2 })}`
                          : "—"}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
