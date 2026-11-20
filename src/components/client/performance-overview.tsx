import { Fragment, useMemo } from "react";
import { Button } from "@/components/ui/button";
import { RoasBadge } from "@/components/app/metrics";
import {
  useClientMonthToDatePerformance,
  useReportCampaigns,
} from "@/features/media-buying/queries";
import {
  eachDay,
  formatReportPeriod,
  reportDayOwners,
  todayDateInput,
  type ReportCoverage,
} from "@/features/media-buying/report-form";
import { ROAS_TARGET, type PerformanceReport, type ReportCampaign } from "@/lib/am";
import {
  formatCurrency,
  formatDecimal,
  formatInteger,
  formatPercentage,
  formatRoasValue,
} from "@/lib/format";

/** One color per report that owns days in the month strip. */
const OWNER_COLORS = [
  "bg-emerald-600",
  "bg-sky-500",
  "bg-amber-500",
  "bg-violet-500",
  "bg-rose-500",
  "bg-teal-400",
];

export const OVERLAP_RULE_TEXT =
  "Each day counts once. When reports overlap, the shortest period wins (daily › week › month › 30-day window); on a tie, the report inside the month, then the most recent.";

function monthLabel(day: string) {
  return new Intl.DateTimeFormat("en-US", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(`${day}T00:00:00Z`));
}

function lastDayOfMonth(day: string) {
  const date = new Date(`${day.slice(0, 7)}-01T00:00:00Z`);
  date.setUTCMonth(date.getUTCMonth() + 1);
  date.setUTCDate(0);
  return date.toISOString().slice(0, 10);
}

function shortDay(day: string) {
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  }).format(new Date(`${day}T00:00:00Z`));
}

/**
 * Current month to date for one client: consolidated numbers from the
 * database plus a day strip showing which report each day comes from.
 */
export function PerformanceMonthCard({
  clientId,
  reports,
}: {
  clientId: string;
  reports: PerformanceReport[];
}) {
  const { data: month, isLoading } = useClientMonthToDatePerformance(clientId);
  const today = month?.window_end ?? todayDateInput();
  const monthStart = month?.window_start ?? `${today.slice(0, 7)}-01`;
  const monthDays = useMemo(() => eachDay(monthStart, lastDayOfMonth(monthStart)), [monthStart]);
  const owners = useMemo(() => reportDayOwners(reports), [reports]);

  const legend = useMemo(() => {
    const items: Array<{ report: PerformanceReport; days: number; color: string }> = [];
    for (const day of monthDays) {
      if (day > today) break;
      const ownerId = owners.get(day);
      if (!ownerId) continue;
      const existing = items.find((item) => item.report.id === ownerId);
      if (existing) existing.days += 1;
      else {
        const report = reports.find((candidate) => candidate.id === ownerId);
        if (report)
          items.push({
            report,
            days: 1,
            color: OWNER_COLORS[items.length % OWNER_COLORS.length] ?? "bg-primary",
          });
      }
    }
    return items;
  }, [monthDays, owners, reports, today]);

  const colorFor = (reportId: string | undefined) =>
    legend.find((item) => item.report.id === reportId)?.color;
  const elapsedDays = monthDays.filter((day) => day <= today).length;
  const coveredDays = month?.covered_days ?? 0;
  const roasDelta =
    month?.roas != null && month.previous_roas != null ? month.roas - month.previous_roas : null;

  return (
    <section className="rounded-lg border border-border bg-card p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-muted-foreground">
            {monthLabel(monthStart)} · month to date
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            {coveredDays} of {elapsedDays} days reported
            {month && month.report_count > 0
              ? ` · from ${month.report_count} report${month.report_count === 1 ? "" : "s"}`
              : ""}
          </p>
        </div>
        <RoasBadge roas={month?.roas ?? null} />
      </div>

      {isLoading ? (
        <p className="mt-4 text-sm text-muted-foreground">Loading...</p>
      ) : (
        <dl className="mt-4 grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-4 lg:grid-cols-8">
          <Figure label="Spend" value={formatCurrency(month?.spend, "USD")} />
          <Figure label="Revenue" value={formatCurrency(month?.revenue, "USD")} />
          <Figure
            label="ROAS"
            value={formatRoasValue(month?.roas)}
            hint={`Target ${ROAS_TARGET}x`}
            tone={month?.roas != null && month.roas < ROAS_TARGET ? "critical" : undefined}
          />
          <Figure
            label="vs last month"
            value={
              roasDelta === null
                ? "—"
                : `${roasDelta > 0 ? "▲ +" : roasDelta < 0 ? "▼ " : ""}${formatDecimal(roasDelta, { minimumFractionDigits: 2 })}`
            }
            hint={
              month
                ? `${formatReportPeriod(month.previous_window_start, month.previous_window_end)}`
                : undefined
            }
          />
          <Figure label="CTR" value={formatPercentage(month?.ctr)} />
          <Figure label="Connect" value={formatPercentage(month?.connect_rate)} />
          <Figure
            label="ATC · IC"
            value={`${formatDecimal(month?.atc, { maximumFractionDigits: 1 })} · ${formatDecimal(month?.ic, { maximumFractionDigits: 1 })}`}
          />
          <Figure
            label="Purchases"
            value={formatDecimal(month?.purchases, { maximumFractionDigits: 1 })}
          />
        </dl>
      )}

      <div className="mt-4 space-y-2">
        <div className="flex gap-[3px]" role="img" aria-label="Which report each day comes from">
          {monthDays.map((day) => {
            const future = day > today;
            const color = colorFor(owners.get(day));
            const owner = reports.find((report) => report.id === owners.get(day));
            return (
              <div
                key={day}
                title={
                  future
                    ? shortDay(day)
                    : owner
                      ? `${shortDay(day)} · ${formatReportPeriod(owner.period, owner.period_end)}`
                      : `${shortDay(day)} · no report`
                }
                className={`h-6 min-w-0 flex-1 rounded-[3px] ${
                  future
                    ? "bg-muted/40"
                    : color
                      ? color
                      : "border border-dashed border-destructive/50 bg-destructive/5"
                }`}
              />
            );
          })}
        </div>
        <div className="flex justify-between text-[10px] tabular-nums text-muted-foreground">
          <span>{shortDay(monthDays[0] ?? monthStart)}</span>
          <span>{shortDay(monthDays[monthDays.length - 1] ?? monthStart)}</span>
        </div>
        <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
          {legend.map((item) => (
            <span key={item.report.id} className="inline-flex items-center gap-1.5">
              <span className={`size-2.5 rounded-[2px] ${item.color}`} aria-hidden="true" />
              {formatReportPeriod(item.report.period, item.report.period_end)}
              <span className="tabular-nums">
                ({item.days} day{item.days === 1 ? "" : "s"})
              </span>
            </span>
          ))}
          {elapsedDays > coveredDays && (
            <span className="inline-flex items-center gap-1.5">
              <span
                className="size-2.5 rounded-[2px] border border-dashed border-destructive/50"
                aria-hidden="true"
              />
              No report ({elapsedDays - coveredDays} day{elapsedDays - coveredDays === 1 ? "" : "s"}
              )
            </span>
          )}
        </div>
      </div>
    </section>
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
  hint?: string | undefined;
  tone?: "critical" | undefined;
}) {
  return (
    <div className="min-w-0">
      <dt className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
        {label}
      </dt>
      <dd
        className={`mt-0.5 truncate text-base font-semibold tabular-nums ${tone === "critical" ? "text-destructive" : ""}`}
      >
        {value}
      </dd>
      {hint && <dd className="truncate text-[11px] text-muted-foreground">{hint}</dd>}
    </div>
  );
}

/** Every logged report with aligned columns and how many of its days count. */
export function ReportHistoryTable({
  reports,
  coverage,
  expanded,
  onToggle,
  onEdit,
}: {
  reports: PerformanceReport[];
  coverage: Map<string, ReportCoverage>;
  expanded: string | null;
  onToggle: (reportId: string) => void;
  onEdit: (report: PerformanceReport) => void;
}) {
  const byId = useMemo(() => new Map(reports.map((report) => [report.id, report])), [reports]);

  return (
    <section className="overflow-hidden rounded-lg border border-border bg-card">
      <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-border px-4 py-3">
        <h3 className="text-sm font-semibold">Logged reports</h3>
        <p className="max-w-2xl text-xs text-muted-foreground">{OVERLAP_RULE_TEXT}</p>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="border-b border-border bg-muted/40 text-left text-[11px] uppercase tracking-wide text-muted-foreground">
            <tr>
              <th className="px-4 py-2 font-medium">Period</th>
              <th className="px-3 py-2 font-medium">Counted</th>
              <th className="px-3 py-2 text-right font-medium">Spend</th>
              <th className="px-3 py-2 text-right font-medium">Revenue</th>
              <th className="px-3 py-2 font-medium">ROAS</th>
              <th className="px-3 py-2 text-right font-medium">CTR</th>
              <th className="px-3 py-2 text-right font-medium">Connect</th>
              <th className="px-3 py-2 text-right font-medium">ATC</th>
              <th className="px-3 py-2 text-right font-medium">IC</th>
              <th className="px-3 py-2 text-right font-medium">Purch.</th>
              <th className="px-3 py-2" aria-label="Actions" />
            </tr>
          </thead>
          <tbody>
            {reports.map((report) => {
              const reportCoverage = coverage.get(report.id);
              const counted = reportCoverage?.countedDays ?? 0;
              const total = reportCoverage?.totalDays ?? 0;
              const notCounted = reportCoverage !== undefined && counted === 0;
              const partly = counted > 0 && counted < total;
              const isOpen = expanded === report.id;
              return (
                <Fragment key={report.id}>
                  <tr
                    className={`cursor-pointer border-b border-border last:border-0 hover:bg-muted/40 ${notCounted ? "text-muted-foreground" : ""}`}
                    onClick={() => onToggle(report.id)}
                  >
                    <td className="whitespace-nowrap px-4 py-2.5 font-medium">
                      <span className="mr-2 text-xs text-muted-foreground">
                        {isOpen ? "▾" : "▸"}
                      </span>
                      {formatReportPeriod(report.period, report.period_end)}
                    </td>
                    <td className="whitespace-nowrap px-3 py-2.5 text-xs tabular-nums">
                      {notCounted ? (
                        <span className="text-muted-foreground">Not counted</span>
                      ) : partly ? (
                        <span className="font-medium text-warning">
                          {counted}/{total} days
                        </span>
                      ) : (
                        <span className="text-muted-foreground">
                          {total} day{total === 1 ? "" : "s"}
                        </span>
                      )}
                    </td>
                    <Num>{formatCurrency(report.spend, "USD")}</Num>
                    <Num>{formatCurrency(report.revenue, "USD")}</Num>
                    <td className="px-3 py-2.5">
                      <RoasBadge roas={report.roas} />
                    </td>
                    <Num>{formatPercentage(report.ctr)}</Num>
                    <Num>{formatPercentage(report.connect_rate)}</Num>
                    <Num>{formatDecimal(report.atc)}</Num>
                    <Num>{formatDecimal(report.ic)}</Num>
                    <Num>{formatInteger(report.purchases)}</Num>
                    <td className="px-3 py-2.5 text-right">
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        onClick={(event) => {
                          event.stopPropagation();
                          onEdit(report);
                        }}
                      >
                        Edit
                      </Button>
                    </td>
                  </tr>
                  {isOpen && (
                    <tr className="border-b border-border bg-muted/20 last:border-0">
                      <td colSpan={11} className="px-4 py-3">
                        <ReportDetails
                          report={report}
                          replacedBy={(reportCoverage?.replacedBy ?? [])
                            .map((id) => byId.get(id))
                            .filter((item): item is PerformanceReport => Boolean(item))}
                          notCounted={notCounted}
                        />
                      </td>
                    </tr>
                  )}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function Num({ children }: { children: React.ReactNode }) {
  return (
    <td className="whitespace-nowrap px-3 py-2.5 text-right text-xs tabular-nums">{children}</td>
  );
}

function ReportDetails({
  report,
  replacedBy,
  notCounted,
}: {
  report: PerformanceReport;
  replacedBy: PerformanceReport[];
  notCounted: boolean;
}) {
  const { data: campaigns, isLoading } = useReportCampaigns(report.id);
  return (
    <div className="space-y-2 text-xs">
      {replacedBy.length > 0 && (
        <p className="text-muted-foreground">
          {notCounted ? "All" : "Some"} of these days come from more specific report
          {replacedBy.length === 1 ? "" : "s"}:{" "}
          <span className="font-medium text-foreground">
            {replacedBy.map((item) => formatReportPeriod(item.period, item.period_end)).join(", ")}
          </span>
          .
        </p>
      )}
      {report.notes && <p className="text-muted-foreground">{report.notes}</p>}
      {isLoading && <p className="text-muted-foreground">Loading campaigns...</p>}
      {!isLoading && !(campaigns ?? []).length && (
        <p className="text-muted-foreground">No campaign-level breakdown for this report.</p>
      )}
      {!!(campaigns ?? []).length && (
        <div className="overflow-x-auto rounded-md border border-border bg-card">
          <table className="w-full">
            <thead className="text-left uppercase tracking-wide text-muted-foreground">
              <tr>
                <th className="px-3 py-1.5">Campaign</th>
                <th className="px-3 py-1.5 text-right">Spend</th>
                <th className="px-3 py-1.5 text-right">Revenue</th>
                <th className="px-3 py-1.5">ROAS</th>
                <th className="px-3 py-1.5 text-right">CTR</th>
                <th className="px-3 py-1.5 text-right">Connect</th>
                <th className="px-3 py-1.5 text-right">ATC</th>
                <th className="px-3 py-1.5 text-right">IC</th>
                <th className="px-3 py-1.5 text-right">Purch.</th>
              </tr>
            </thead>
            <tbody>
              {(campaigns as ReportCampaign[]).map((campaign) => (
                <tr key={campaign.id} className="border-t border-border">
                  <td className="px-3 py-1.5">{campaign.campaign_name}</td>
                  <td className="px-3 py-1.5 text-right tabular-nums">
                    {formatCurrency(campaign.spend, "USD")}
                  </td>
                  <td className="px-3 py-1.5 text-right tabular-nums">
                    {formatCurrency(campaign.revenue, "USD")}
                  </td>
                  <td className="px-3 py-1.5">
                    <RoasBadge roas={campaign.roas} />
                  </td>
                  <td className="px-3 py-1.5 text-right tabular-nums">
                    {formatPercentage(campaign.ctr)}
                  </td>
                  <td className="px-3 py-1.5 text-right tabular-nums">
                    {formatPercentage(campaign.connect_rate)}
                  </td>
                  <td className="px-3 py-1.5 text-right tabular-nums">
                    {formatDecimal(campaign.atc)}
                  </td>
                  <td className="px-3 py-1.5 text-right tabular-nums">
                    {formatDecimal(campaign.ic)}
                  </td>
                  <td className="px-3 py-1.5 text-right tabular-nums">
                    {formatInteger(campaign.purchases)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
