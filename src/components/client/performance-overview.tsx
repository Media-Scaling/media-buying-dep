import { Fragment, useMemo } from "react";
import { Button } from "@/components/ui/button";
import { SourceLabel } from "@/components/app/source-label";
import { canUseMeta, periodSource } from "@/features/media-buying/meta-model";
import { useClientDaySources, useClientMetaStatus } from "@/features/media-buying/meta-queries";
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
import type { PerformanceReport, ReportCampaign } from "@/lib/am";
import {
  formatCurrency,
  formatDecimal,
  formatInteger,
  formatPercentage,
  formatRoasValue,
} from "@/lib/format";

/** Days imported from Meta in the month strip. */
const META_COLOR = "bg-primary";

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
  "Each day counts once. When reports overlap, the most specific (shortest) report wins; a longer report only adds what the shorter reports inside it do not already cover. This applies per field, so a report only counts in the fields it filled.";

const META_RULE_TEXT =
  "On days imported from Meta, Meta's ad numbers are used and the report gives the rest.";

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

  const { status: metaStatus, days: daySources } = useClientDaySources(clientId, {
    from: monthStart,
    to: today,
  });
  const metaDays = useMemo(
    () => new Set((daySources ?? []).flatMap((row) => (row.source === "meta" ? [row.day] : []))),
    [daySources],
  );

  const legend = useMemo(() => {
    const items: Array<{ report: PerformanceReport; days: number; color: string }> = [];
    for (const day of monthDays) {
      if (day > today) break;
      if (metaDays.has(day)) continue;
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
  }, [monthDays, metaDays, owners, reports, today]);

  const colorFor = (reportId: string | undefined) =>
    legend.find((item) => item.report.id === reportId)?.color;
  const elapsedDays = monthDays.filter((day) => day <= today).length;
  const coveredDays = month?.covered_days ?? 0;
  const source = periodSource({
    metaDays: metaDays.size,
    coveredDays,
    reportCount: month?.report_count ?? 0,
  });
  const cplDelta =
    month?.cpl != null && month.previous_cpl != null ? month.cpl - month.previous_cpl : null;

  return (
    <section className="rounded-xl bg-card p-4 shadow-card sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-xs font-semibold text-muted-foreground">
            {monthLabel(monthStart)} · month to date
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            {coveredDays} of {elapsedDays} days reported
            {month && month.report_count > 0
              ? ` · from ${month.report_count} report${month.report_count === 1 ? "" : "s"}`
              : ""}
          </p>
        </div>
        {month && metaStatus && daySources && (
          <SourceLabel source={source} lastSuccessAt={metaStatus.last_success_at} />
        )}
      </div>

      {isLoading ? (
        <p className="mt-4 text-sm text-muted-foreground">Loading...</p>
      ) : (
        <dl className="mt-4 grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-4 lg:grid-cols-8">
          <Figure label="Spend" value={formatCurrency(month?.spend, "USD")} />
          <Figure label="Impressions" value={formatInteger(month?.impressions)} />
          <Figure label="Clicks" value={formatInteger(month?.clicks)} />
          <Figure label="CTR" value={formatPercentage(month?.ctr)} />
          <Figure
            label="Leads · booked"
            value={`${formatDecimal(month?.leads, { maximumFractionDigits: 1 })} · ${formatDecimal(month?.booked_calls, { maximumFractionDigits: 1 })}`}
          />
          <Figure label="CPL" value={formatCurrency(month?.cpl, "USD")} />
          <Figure
            label="CPL vs last month"
            value={
              cplDelta === null
                ? "—"
                : `${cplDelta > 0 ? "▲ +" : cplDelta < 0 ? "▼ " : ""}${formatCurrency(cplDelta, "USD")}`
            }
            hint={
              month
                ? `${formatReportPeriod(month.previous_window_start, month.previous_window_end)}`
                : undefined
            }
          />
          <Figure
            label="Cost / booked call"
            value={formatCurrency(month?.cost_per_booked_call, "USD")}
          />
        </dl>
      )}

      <div className="mt-4 space-y-2">
        <div className="flex gap-[3px]" role="img" aria-label="Where each day comes from">
          {monthDays.map((day) => {
            const future = day > today;
            const imported = metaDays.has(day);
            const color = imported ? META_COLOR : colorFor(owners.get(day));
            const owner = reports.find((report) => report.id === owners.get(day));
            return (
              <div
                key={day}
                title={
                  imported
                    ? `${shortDay(day)} · Meta`
                    : future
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
          {metaDays.size > 0 && (
            <span className="inline-flex items-center gap-1.5">
              <span className={`size-2.5 rounded-[2px] ${META_COLOR}`} aria-hidden="true" />
              Meta
              <span className="tabular-nums">
                ({metaDays.size} day{metaDays.size === 1 ? "" : "s"})
              </span>
            </span>
          )}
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
      <dt className="text-xs font-medium text-muted-foreground">{label}</dt>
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
  clientId,
  reports,
  coverage,
  expanded,
  onToggle,
  onEdit,
}: {
  clientId: string;
  reports: PerformanceReport[];
  coverage: Map<string, ReportCoverage>;
  expanded: string | null;
  onToggle: (reportId: string) => void;
  /** Omitted for read-only users: no Edit button. */
  onEdit?: ((report: PerformanceReport) => void) | undefined;
}) {
  const { data: metaStatus } = useClientMetaStatus(clientId);
  const byId = useMemo(() => new Map(reports.map((report) => [report.id, report])), [reports]);

  return (
    <section className="overflow-hidden rounded-xl bg-card shadow-card">
      <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-separator px-4 py-3">
        <h3 className="text-[15px] font-semibold tracking-[-0.01em]">Logged reports</h3>
        <p className="max-w-2xl text-xs text-muted-foreground">
          {OVERLAP_RULE_TEXT}
          {metaStatus && canUseMeta(metaStatus) ? ` ${META_RULE_TEXT}` : ""}
        </p>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[1280px] text-sm">
          <thead className="border-b border-separator bg-sunk text-left">
            <tr>
              <th className="h-9 px-3 font-semibold">Period</th>
              <th className="h-9 px-3 font-semibold">Counted</th>
              <th className="h-9 px-3 text-right font-semibold">Spend</th>
              <th className="h-9 px-3 text-right font-semibold">Impr.</th>
              <th className="h-9 px-3 text-right font-semibold">Clicks</th>
              <th className="h-9 px-3 text-right font-semibold">CTR</th>
              <th className="h-9 px-3 text-right font-semibold">Page views</th>
              <th className="h-9 px-3 text-right font-semibold">Leads</th>
              <th className="h-9 px-3 text-right font-semibold">CPL</th>
              <th className="h-9 px-3 text-right font-semibold">Booked</th>
              <th className="h-9 px-3 text-right font-semibold">Cost/booked</th>
              <th className="h-9 px-3 text-right font-semibold">Sales</th>
              <th className="h-9 px-3 text-right font-semibold">Revenue</th>
              <th className="h-9 px-3 text-right font-semibold">ROAS</th>
              <th className="h-9 px-3" aria-label="Actions" />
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
                    className={`cursor-pointer border-b border-separator transition-colors last:border-0 hover:bg-muted/40 ${notCounted ? "text-muted-foreground" : ""}`}
                    onClick={() => onToggle(report.id)}
                  >
                    <td className="whitespace-nowrap px-3 py-2.5 font-medium">
                      <span className="mr-2 text-xs text-muted-foreground">
                        {isOpen ? "▾" : "▸"}
                      </span>
                      {formatReportPeriod(report.period, report.period_end)}
                    </td>
                    <td className="whitespace-nowrap px-3 py-2.5 tabular-nums">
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
                    <Num>{formatInteger(report.impressions)}</Num>
                    <Num>{formatInteger(report.clicks)}</Num>
                    <Num>{formatPercentage(report.ctr)}</Num>
                    <Num>{formatInteger(report.page_views)}</Num>
                    <Num>{formatInteger(report.leads)}</Num>
                    <Num>{formatCurrency(report.cpl, "USD")}</Num>
                    <Num>{formatInteger(report.booked_calls)}</Num>
                    <Num>{formatCurrency(report.cost_per_booked_call, "USD")}</Num>
                    <Num>{formatInteger(report.sales)}</Num>
                    <Num>{formatCurrency(report.revenue, "USD")}</Num>
                    <Num>{formatRoasValue(report.roas)}</Num>
                    <td className="px-3 py-2.5 text-right">
                      {onEdit && (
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
                      )}
                    </td>
                  </tr>
                  {isOpen && (
                    <tr className="border-b border-separator last:border-0">
                      <td colSpan={15} className="px-3 py-2.5">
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
  return <td className="whitespace-nowrap px-3 py-2.5 text-right tabular-nums">{children}</td>;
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
    <div className="space-y-2 text-[13px]">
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
        <div className="overflow-x-auto rounded-lg bg-sunk">
          <table className="w-full min-w-[960px] text-sm">
            <thead className="border-b border-separator text-left">
              <tr>
                <th className="h-9 px-3 font-semibold">Campaign</th>
                <th className="h-9 px-3 text-right font-semibold">Spend</th>
                <th className="h-9 px-3 text-right font-semibold">Impr.</th>
                <th className="h-9 px-3 text-right font-semibold">Clicks</th>
                <th className="h-9 px-3 text-right font-semibold">CTR</th>
                <th className="h-9 px-3 text-right font-semibold">Page views</th>
                <th className="h-9 px-3 text-right font-semibold">Leads</th>
                <th className="h-9 px-3 text-right font-semibold">CPL</th>
                <th className="h-9 px-3 text-right font-semibold">Booked</th>
                <th className="h-9 px-3 text-right font-semibold">Sales</th>
                <th className="h-9 px-3 text-right font-semibold">Revenue</th>
                <th className="h-9 px-3 text-right font-semibold">ROAS</th>
              </tr>
            </thead>
            <tbody>
              {(campaigns as ReportCampaign[]).map((campaign) => (
                <tr key={campaign.id} className="border-t border-separator">
                  <td className="px-3 py-2.5">{campaign.campaign_name}</td>
                  <td className="px-3 py-2.5 text-right tabular-nums">
                    {formatCurrency(campaign.spend, "USD")}
                  </td>
                  <td className="px-3 py-2.5 text-right tabular-nums">
                    {formatInteger(campaign.impressions)}
                  </td>
                  <td className="px-3 py-2.5 text-right tabular-nums">
                    {formatInteger(campaign.clicks)}
                  </td>
                  <td className="px-3 py-2.5 text-right tabular-nums">
                    {formatPercentage(campaign.ctr)}
                  </td>
                  <td className="px-3 py-2.5 text-right tabular-nums">
                    {formatInteger(campaign.page_views)}
                  </td>
                  <td className="px-3 py-2.5 text-right tabular-nums">
                    {formatInteger(campaign.leads)}
                  </td>
                  <td className="px-3 py-2.5 text-right tabular-nums">
                    {formatCurrency(campaign.cpl, "USD")}
                  </td>
                  <td className="px-3 py-2.5 text-right tabular-nums">
                    {formatInteger(campaign.booked_calls)}
                  </td>
                  <td className="px-3 py-2.5 text-right tabular-nums">
                    {formatInteger(campaign.sales)}
                  </td>
                  <td className="px-3 py-2.5 text-right tabular-nums">
                    {formatCurrency(campaign.revenue, "USD")}
                  </td>
                  <td className="px-3 py-2.5 text-right tabular-nums">
                    {formatRoasValue(campaign.roas)}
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
