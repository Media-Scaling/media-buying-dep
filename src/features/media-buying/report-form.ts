import type { PerformanceReport } from "../../lib/am.ts";
import { businessDate } from "../../lib/business-calendar.ts";
import { parseNumberInput } from "../../lib/numeric-input.ts";

export type ReportPeriodMode = "daily" | "range";

export function findReportForPeriod(
  reports: PerformanceReport[],
  periodStart: string,
  periodEnd: string,
) {
  if (!periodStart || !periodEnd) return null;
  return (
    reports.find((report) => report.period === periodStart && report.period_end === periodEnd) ??
    null
  );
}

/** Reports that share at least one day with the period, except the exact match. */
export function findOverlappingReports(
  reports: PerformanceReport[],
  periodStart: string,
  periodEnd: string,
) {
  if (!periodStart || !periodEnd || periodEnd < periodStart) return [];
  return reports.filter(
    (report) =>
      report.period <= periodEnd &&
      report.period_end >= periodStart &&
      !(report.period === periodStart && report.period_end === periodEnd),
  );
}

export type ReportCounts = {
  spend: number | null;
  impressions: number | null;
  clicks: number | null;
  leads: number | null;
  booked_calls: number | null;
  /** 0008 funnel fields; optional so older callers keep compiling. */
  page_views?: number | null;
  sales?: number | null;
  revenue?: number | null;
};

export type ReportMetricKey = keyof Required<ReportCounts>;

/**
 * Every value a report (or campaign) stores, in form order, with the parsing
 * rules the database enforces (all optional, >= 0; counts are whole numbers).
 * The UI renders its inputs from this list.
 */
export const REPORT_METRIC_FIELDS = [
  { key: "spend", label: "Spend", integer: false, money: true },
  { key: "impressions", label: "Impressions", integer: true, money: false },
  { key: "clicks", label: "Clicks", integer: true, money: false },
  { key: "page_views", label: "Page views", integer: true, money: false },
  { key: "leads", label: "Leads", integer: true, money: false },
  { key: "booked_calls", label: "Bookings", integer: true, money: false },
  { key: "sales", label: "Sales", integer: true, money: false },
  { key: "revenue", label: "Revenue", integer: false, money: true },
] as const satisfies ReadonlyArray<{
  key: ReportMetricKey;
  label: string;
  integer: boolean;
  money: boolean;
}>;

export type ReportMetricValues = { [K in ReportMetricKey]: number | null };
export type ReportMetricInputs = Partial<Record<ReportMetricKey, string>>;

/**
 * Parses the form strings into the values saved on performance_reports (or a
 * campaign). A missing or empty field is NULL. Throws the first validation
 * error, prefixed with `labelPrefix` (e.g. "Campaign 2").
 */
export function parseReportMetricInputs(
  inputs: ReportMetricInputs,
  labelPrefix?: string,
): ReportMetricValues {
  const values = {} as ReportMetricValues;
  for (const field of REPORT_METRIC_FIELDS) {
    const label = labelPrefix ? `${labelPrefix} ${field.label.toLowerCase()}` : field.label;
    const parsed = parseNumberInput(inputs[field.key] ?? "", {
      label,
      integer: field.integer,
      min: 0,
    });
    if (!parsed.ok) throw new Error(parsed.error);
    values[field.key] = parsed.value;
  }
  return values;
}

function ratio(
  numerator: number | null | undefined,
  denominator: number | null | undefined,
  factor = 1,
) {
  if (numerator == null || denominator == null || denominator <= 0) return null;
  return Math.round(((numerator * factor) / denominator) * 100) / 100;
}

/**
 * The ratios the database stores as generated columns, with the same rules and
 * rounding (2 decimals, NULL when the denominator is 0 or a value is missing):
 * CTR, connect, opt-in, booking and close rates are percentages, ROAS is a
 * ratio (3.25 = 3.25x).
 */
export function calculateReportMetrics(counts: ReportCounts) {
  return {
    ctr: ratio(counts.clicks, counts.impressions, 100),
    cpc: ratio(counts.spend, counts.clicks),
    cpl: ratio(counts.spend, counts.leads),
    cost_per_booked_call: ratio(counts.spend, counts.booked_calls),
    connect_rate: ratio(counts.page_views, counts.clicks, 100),
    cost_per_sale: ratio(counts.spend, counts.sales),
    roas: ratio(counts.revenue, counts.spend),
    opt_in_rate: ratio(counts.leads, counts.page_views, 100),
    booking_rate: ratio(counts.booked_calls, counts.leads, 100),
    close_rate: ratio(counts.sales, counts.booked_calls, 100),
  };
}

type PreviewInputs = Record<"spend" | "impressions" | "clicks" | "leads" | "booked_calls", string> &
  Partial<Record<"page_views" | "sales" | "revenue", string>>;

/** Live preview for the form; a field that is empty or invalid counts as missing. */
export function previewReportMetrics(values: PreviewInputs) {
  const counts = {} as ReportMetricValues;
  for (const field of REPORT_METRIC_FIELDS) {
    const parsed = parseNumberInput(values[field.key] ?? "", { label: field.label, min: 0 });
    counts[field.key] = parsed.ok ? parsed.value : null;
  }
  return calculateReportMetrics(counts);
}

export type ReportCoverage = {
  countedDays: number;
  totalDays: number;
  /** Reports that own the days this report does not count for. */
  replacedBy: string[];
};

type CoverageReport = Pick<
  PerformanceReport,
  "id" | "period" | "period_end" | "updated_at" | "created_at"
>;

/**
 * Which report owns each day (mirrors the client_performance_month_to_date
 * view). On a day covered by more than one report the owner is:
 * 1. the report with the shortest period (daily > week > month > 30 days);
 * 2. on a tie, the one with fewer days outside that day's calendar month;
 * 3. on a tie, the most recently saved one.
 */
export function reportDayOwners(reports: CoverageReport[]) {
  const candidates = new Map<string, CoverageReport[]>();
  for (const report of reports) {
    for (const day of eachDay(report.period, report.period_end)) {
      const list = candidates.get(day) ?? [];
      list.push(report);
      candidates.set(day, list);
    }
  }
  const owners = new Map<string, string>();
  for (const [day, list] of candidates) {
    const [owner] = [...list].sort((a, b) => compareForDay(a, b, day));
    if (owner) owners.set(day, owner.id);
  }
  return owners;
}

/** How many days of each report count in the totals, and who took the rest. */
export function reportCoverage(reports: CoverageReport[]) {
  const owners = reportDayOwners(reports);
  const coverage = new Map<string, ReportCoverage>();
  for (const report of reports) {
    let countedDays = 0;
    let totalDays = 0;
    const replacedBy = new Set<string>();
    for (const day of eachDay(report.period, report.period_end)) {
      totalDays += 1;
      const owner = owners.get(day);
      if (owner === report.id) countedDays += 1;
      else if (owner) replacedBy.add(owner);
    }
    coverage.set(report.id, { countedDays, totalDays, replacedBy: [...replacedBy] });
  }
  return coverage;
}

/** Every date (YYYY-MM-DD) from start to end, inclusive. */
export function eachDay(start: string, end: string) {
  const days: string[] = [];
  const cursor = new Date(`${start}T00:00:00Z`);
  const last = new Date(`${end}T00:00:00Z`);
  if (Number.isNaN(cursor.getTime()) || Number.isNaN(last.getTime())) return days;
  while (cursor <= last) {
    days.push(cursor.toISOString().slice(0, 10));
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  return days;
}

function compareForDay(a: CoverageReport, b: CoverageReport, day: string) {
  return (
    periodDays(a) - periodDays(b) ||
    daysOutsideMonth(a, day) - daysOutsideMonth(b, day) ||
    Date.parse(b.updated_at) - Date.parse(a.updated_at) ||
    Date.parse(b.created_at) - Date.parse(a.created_at) ||
    (a.id < b.id ? 1 : a.id > b.id ? -1 : 0)
  );
}

function periodDays(report: CoverageReport) {
  return dayNumber(report.period_end) - dayNumber(report.period) + 1;
}

function daysOutsideMonth(report: CoverageReport, day: string) {
  const monthStart = `${day.slice(0, 7)}-01`;
  const next = new Date(`${monthStart}T00:00:00Z`);
  next.setUTCMonth(next.getUTCMonth() + 1);
  next.setUTCDate(0);
  const monthEnd = next.toISOString().slice(0, 10);
  const inside =
    dayNumber(report.period_end < monthEnd ? report.period_end : monthEnd) -
    dayNumber(report.period > monthStart ? report.period : monthStart) +
    1;
  return periodDays(report) - Math.max(inside, 0);
}

function dayNumber(value: string) {
  return Math.round(Date.parse(`${value}T00:00:00Z`) / 86_400_000);
}

export function reportPeriodMode(report: Pick<PerformanceReport, "period" | "period_end">) {
  return report.period === report.period_end ? ("daily" as const) : ("range" as const);
}

export function validateReportPeriod(periodStart: string, periodEnd: string) {
  if (!periodStart || !periodEnd) throw new Error("Select the report date or date range.");
  if (periodEnd < periodStart) throw new Error("The end date must be on or after the start date.");
  return { periodStart, periodEnd };
}

export function formatReportPeriod(periodStart: string, periodEnd: string) {
  const start = formatDateValue(periodStart);
  if (periodStart === periodEnd) return start;
  return `${start} – ${formatDateValue(periodEnd)}`;
}

/** Today on the business calendar (same day the database uses for month to date). */
export function todayDateInput(now = new Date()) {
  return businessDate(now);
}

function formatDateValue(value: string) {
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(`${value}T00:00:00Z`));
}
