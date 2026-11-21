import { createFileRoute, Link } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { useClientsData } from "@/features/portfolio/queries";
import { useMonthToDatePerformance } from "@/features/media-buying/queries";
import { formatReportPeriod } from "@/features/media-buying/report-form";
import { requireCapabilityAccess } from "@/features/management/authorization";
import { SortableTh } from "@/components/app/sortable-th";
import { SummaryCard } from "@/components/app/summary-card";
import { type ClientPerformanceMonthToDate, isInactiveStatus } from "@/lib/am";
import { formatCurrency, formatDecimal, formatInteger, formatPercentage } from "@/lib/format";

export const Route = createFileRoute("/_authenticated/reports")({
  head: () => ({
    meta: [
      { title: "Reports | Media Buying Hub" },
      {
        name: "description",
        content:
          "Portfolio-wide Meta Ads performance: month-to-date spend, leads, booked calls, CPL and cost per booked call per client.",
      },
      { property: "og:title", content: "Reports | Media Buying Hub" },
      { property: "og:description", content: "Portfolio-wide Meta Ads performance." },
    ],
  }),
  beforeLoad: requireCapabilityAccess("reports.portfolio"),
  component: ReportsPage,
});

type SortKey = "client" | "period" | "spend" | "leads" | "cpl" | "booked";

/** Functional baseline; layout and copy are for the front-end pass. */
function ReportsPage() {
  const { data: allClientsData, isLoading: clientsLoading } = useClientsData();
  // Inactive accounts (Paused, Churn) are not worked actively: no totals or rows for them.
  const clientsData = useMemo(
    () => (allClientsData ?? []).filter(({ client }) => !isInactiveStatus(client.status)),
    [allClientsData],
  );
  const inactiveCount = (allClientsData?.length ?? 0) - clientsData.length;
  const { data: performanceData, isLoading: reportsLoading } = useMonthToDatePerformance();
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

  const byClient = useMemo(() => {
    const map = new Map<string, ClientPerformanceMonthToDate>();
    for (const row of performanceData ?? []) map.set(row.client_id, row);
    return map;
  }, [performanceData]);

  const monthWindow = performanceData?.[0] ?? null;

  const rows = useMemo(() => {
    const all = clientsData.map(({ client }) => {
      const performance = byClient.get(client.id) ?? null;
      const current = performance && performance.report_count > 0 ? performance : null;
      return { client, performance, current };
    });
    const filtered = all.filter((r) => {
      if (onlyMissing && r.current) return false;
      const term = search.trim().toLowerCase();
      if (term && !`${r.client.name} ${r.client.business ?? ""}`.toLowerCase().includes(term))
        return false;
      return true;
    });
    const dir = sortDir === "asc" ? 1 : -1;
    const value = (row: (typeof all)[number]) => {
      switch (sortKey) {
        case "period":
          return row.current?.covered_days ?? -1;
        case "spend":
          return row.current?.spend ?? -1;
        case "leads":
          return row.current?.leads ?? -1;
        case "cpl":
          return row.current?.cpl ?? -1;
        case "booked":
          return row.current?.booked_calls ?? -1;
        default:
          return 0;
      }
    };
    return [...filtered].sort((a, b) =>
      sortKey === "client"
        ? dir * a.client.name.localeCompare(b.client.name)
        : dir * (value(a) - value(b)),
    );
  }, [clientsData, byClient, onlyMissing, search, sortKey, sortDir]);

  const summary = useMemo(() => {
    const withData = clientsData
      .map(({ client }) => byClient.get(client.id) ?? null)
      .filter((r): r is ClientPerformanceMonthToDate => r !== null && r.report_count > 0);
    const sum = (key: "spend" | "leads" | "booked_calls") =>
      withData.reduce((total, row) => total + (row[key] ?? 0), 0);
    const spend = sum("spend");
    const leads = sum("leads");
    const booked = sum("booked_calls");
    return {
      total: clientsData.length,
      withData: withData.length,
      spend,
      leads,
      booked,
      cpl: leads > 0 ? spend / leads : null,
    };
  }, [clientsData, byClient]);

  const isLoading = clientsLoading || reportsLoading;

  return (
    <div className="space-y-5">
      <div>
        <p className="eyebrow">Media buying</p>
        <h1 className="mt-1.5 text-[26px] leading-tight font-extrabold tracking-[-0.02em] sm:text-[30px]">
          Reports
        </h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Month to date
          {monthWindow
            ? ` (${formatReportPeriod(monthWindow.window_start, monthWindow.window_end)})`
            : ""}{" "}
          per client. Each day counts once: when reports overlap, the most specific one (shortest
          period) wins.
          {inactiveCount > 0 &&
            ` ${inactiveCount} inactive client${inactiveCount === 1 ? "" : "s"} not counted.`}
        </p>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <SummaryCard label="Reported this month" value={`${summary.withData}/${summary.total}`} />
        <SummaryCard label="Spend" value={formatCurrency(summary.spend, "USD")} />
        <SummaryCard
          label="Leads · booked calls"
          value={`${formatDecimal(summary.leads, { maximumFractionDigits: 0 })} · ${formatDecimal(summary.booked, { maximumFractionDigits: 0 })}`}
        />
        <SummaryCard label="Blended CPL" value={formatCurrency(summary.cpl, "USD")} />
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <input
          placeholder="Search by client or business"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className="h-9 w-64 rounded-md border border-input bg-background px-3 text-sm"
        />
        <label className="flex items-center gap-1.5 text-sm text-muted-foreground">
          <input
            type="checkbox"
            checked={onlyMissing}
            onChange={(e) => setOnlyMissing(e.target.checked)}
          />
          Only clients without a report this month
        </label>
      </div>

      <div className="overflow-x-auto rounded-xl border border-border bg-card">
        <table className="w-full text-sm">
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
                sortKey="period"
                currentKey={sortKey}
                dir={sortDir}
                onSort={toggleSort}
              />
              <SortableTh
                label="Spend"
                sortKey="spend"
                currentKey={sortKey}
                dir={sortDir}
                onSort={toggleSort}
              />
              <th className="px-3 py-2 font-medium">Impr.</th>
              <th className="px-3 py-2 font-medium">CTR</th>
              <th className="px-3 py-2 font-medium">CPC</th>
              <SortableTh
                label="Leads"
                sortKey="leads"
                currentKey={sortKey}
                dir={sortDir}
                onSort={toggleSort}
              />
              <SortableTh
                label="CPL"
                sortKey="cpl"
                currentKey={sortKey}
                dir={sortDir}
                onSort={toggleSort}
              />
              <SortableTh
                label="Booked"
                sortKey="booked"
                currentKey={sortKey}
                dir={sortDir}
                onSort={toggleSort}
              />
              <th className="px-3 py-2 font-medium">Cost/booked</th>
              <th className="px-3 py-2 font-medium" title="CPL change vs the same days last month">
                CPL vs last month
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
              const trend =
                current?.cpl != null && performance?.previous_cpl != null
                  ? current.cpl - performance.previous_cpl
                  : null;
              const cell = "px-3 py-2 text-xs tabular-nums text-muted-foreground";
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
                    {client.business && (
                      <span className="block text-[11px] text-muted-foreground">
                        {client.business}
                      </span>
                    )}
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
                  <td className={cell}>{formatCurrency(current?.spend, "USD")}</td>
                  <td className={cell}>{formatInteger(current?.impressions)}</td>
                  <td className={cell}>{formatPercentage(current?.ctr)}</td>
                  <td className={cell}>{formatCurrency(current?.cpc, "USD")}</td>
                  <td className={cell}>
                    {formatDecimal(current?.leads, { maximumFractionDigits: 1 })}
                  </td>
                  <td className={cell}>{formatCurrency(current?.cpl, "USD")}</td>
                  <td className={cell}>
                    {formatDecimal(current?.booked_calls, { maximumFractionDigits: 1 })}
                  </td>
                  <td className={cell}>{formatCurrency(current?.cost_per_booked_call, "USD")}</td>
                  <td className={cell}>
                    {trend === null
                      ? "—"
                      : trend > 0
                        ? `▲ +${formatCurrency(trend, "USD")}`
                        : trend < 0
                          ? `▼ ${formatCurrency(trend, "USD")}`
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
