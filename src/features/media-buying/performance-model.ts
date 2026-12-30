import { isValidRange, type DateRange } from "../../lib/compare-periods.ts";

/**
 * Typed shapes and argument builders for the period RPCs of migrations 0008,
 * 0009 and 0015 (management_dashboard, performance_by_client,
 * performance_series, pipeline_series). Every metric and ratio is computed by the database; this
 * file only normalizes numbers and builds stable cache keys.
 */

/** Filters shared by every period RPC. Empty or missing = no filter. */
export type PerformanceFilters = {
  clientIds?: readonly string[];
  clientPartnerIds?: readonly string[];
  nicheIds?: readonly string[];
  /** Only clients that are not paused or churned today (default false). */
  activeOnly?: boolean;
};

export type PerformancePeriodParams = PerformanceFilters & {
  range: DateRange;
  /** Comparison period; null/undefined = no comparison. */
  compare?: DateRange | null;
};

export type PerformanceSeriesParams = PerformanceFilters & {
  range: DateRange;
  /** One series per client in scope instead of one summed series. */
  byClient?: boolean;
};

export type PipelineSeriesParams = Omit<PerformanceFilters, "activeOnly"> & { range: DateRange };

export const METRIC_KEYS = [
  "spend",
  "impressions",
  "clicks",
  "page_views",
  "leads",
  "booked_calls",
  "sales",
  "revenue",
  "ctr",
  "cpc",
  "connect_rate",
  "cpl",
  "cost_per_booking",
  "cost_per_sale",
  "roas",
  // 0009: funnel step rates (percent). Opt-in and close only count reports that
  // filled page views / sales; booking is bookings / leads of every report.
  "opt_in_rate",
  "booking_rate",
  "close_rate",
] as const;
export type MetricKey = (typeof METRIC_KEYS)[number];

/** Totals for one period. NULL = nothing reported for that field. */
export type PerformanceMetrics = Record<MetricKey, number | null>;

export type PerformanceTotals = PerformanceMetrics & {
  report_count: number;
  /** Distinct days with at least one counted report (per client: its covered days). */
  covered_days: number;
  covered_from: string | null;
  covered_to: string | null;
};

/** Something was reported or imported. Days Meta covers have no typed report. */
export function hasPeriodData(totals: Pick<PerformanceTotals, "report_count" | "covered_days">) {
  return totals.report_count > 0 || totals.covered_days > 0;
}

export type PeriodCoverage = {
  days: number;
  coveredDays: number;
  clientsInScope: number;
  clientsWithData: number;
  /** Sum over clients of the days each one has reported. */
  coveredClientDays: number;
  /** No data at all in the period, typed or from Meta. */
  isEmpty: boolean;
  /**
   * Some client that reported in the period has days without data (or some day
   * has no data at all), so totals may be understated.
   */
  isPartial: boolean;
};

/** Results of the management dashboard (0015); every value comes from the database. */
export type DashboardResultKey = Extract<
  MetricKey,
  | "spend"
  | "revenue"
  | "roas"
  | "sales"
  | "close_rate"
  | "cost_per_sale"
  | "leads"
  | "booked_calls"
  | "booking_rate"
>;

export const DASHBOARD_RESULT_KEYS: readonly DashboardResultKey[] = [
  "spend",
  "revenue",
  "roas",
  "sales",
  "close_rate",
  "cost_per_sale",
  "leads",
  "booked_calls",
  "booking_rate",
];

export type DashboardClientKey = "active_clients" | "new_clients_30d" | "new_clients_120d";

export const DASHBOARD_CLIENT_KEYS: readonly DashboardClientKey[] = [
  "active_clients",
  "new_clients_30d",
  "new_clients_120d",
];

/** One period of management_dashboard. NULL = not reported (or no client history yet). */
export type DashboardPeriod = Record<DashboardResultKey, number | null> &
  Record<DashboardClientKey, number | null> & {
    range: DateRange;
    /** The day the client counts refer to: the period end, or today if earlier. */
    asOf: string | null;
    reportCount: number;
    coverage: PeriodCoverage;
  };

export type ManagementDashboard = {
  clientsInScope: number;
  current: DashboardPeriod;
  /** null when no comparison period was requested. */
  previous: DashboardPeriod | null;
};

export type ClientPerformance = {
  client_id: string;
  current: PerformanceTotals & { days: number; isPartial: boolean };
  previous: (PerformanceTotals & { days: number; isPartial: boolean }) | null;
};

export type MetricSeriesPoint = PerformanceMetrics & {
  day: string;
  /** null for the summed series. */
  client_id: string | null;
  clients_with_data: number;
};

export type PipelineStage =
  "Onboarding" | "Build" | "Approval" | "Editing" | "Go live" | "Optimize" | "Scale" | "Paused";

export type PipelineSeriesPoint = {
  day: string;
  /** false before the first snapshot and after business today: counts are null. */
  has_data: boolean;
  clients: number | null;
  in_pipeline: number | null;
  building: number | null;
  onboarding: number | null;
  ads_live: number | null;
  paused: number | null;
  churned: number | null;
  vsl_recorded: number | null;
  stage_counts: Partial<Record<PipelineStage, number>> | null;
};

/** How the UI shows and judges each metric. "down" = lower is better. */
export const PERFORMANCE_METRICS: ReadonlyArray<{
  key: MetricKey;
  label: string;
  format: "money" | "number" | "percent" | "ratio";
  better: "up" | "down" | "neutral";
}> = [
  { key: "spend", label: "Spend", format: "money", better: "neutral" },
  { key: "clicks", label: "Clicks", format: "number", better: "up" },
  { key: "page_views", label: "Page views", format: "number", better: "up" },
  { key: "connect_rate", label: "Connect rate", format: "percent", better: "up" },
  { key: "leads", label: "Leads", format: "number", better: "up" },
  { key: "opt_in_rate", label: "Opt-in rate", format: "percent", better: "up" },
  { key: "cpl", label: "Cost per lead", format: "money", better: "down" },
  { key: "booked_calls", label: "Bookings", format: "number", better: "up" },
  { key: "booking_rate", label: "Booking rate", format: "percent", better: "up" },
  { key: "cost_per_booking", label: "Cost per booking", format: "money", better: "down" },
  { key: "sales", label: "Sales", format: "number", better: "up" },
  { key: "close_rate", label: "Close rate", format: "percent", better: "up" },
  { key: "cost_per_sale", label: "Cost per sale", format: "money", better: "down" },
  { key: "revenue", label: "Revenue", format: "money", better: "up" },
  { key: "roas", label: "ROAS", format: "ratio", better: "up" },
  { key: "impressions", label: "Impressions", format: "number", better: "up" },
  { key: "ctr", label: "CTR", format: "percent", better: "up" },
  { key: "cpc", label: "CPC", format: "money", better: "down" },
];

// --- RPC arguments ---

type FilterArgs = {
  p_client_ids?: string[];
  p_client_partner_ids?: string[];
  p_niche_ids?: string[];
};

function ids(values: readonly string[] | undefined) {
  return values && values.length > 0 ? [...new Set(values)].sort() : null;
}

/** Only non-empty filters are sent; the RPC treats a missing filter as "all". */
function filterArgs(filters: PerformanceFilters): FilterArgs {
  const args: FilterArgs = {};
  const clientIds = ids(filters.clientIds);
  const partnerIds = ids(filters.clientPartnerIds);
  const nicheIds = ids(filters.nicheIds);
  if (clientIds) args.p_client_ids = clientIds;
  if (partnerIds) args.p_client_partner_ids = partnerIds;
  if (nicheIds) args.p_niche_ids = nicheIds;
  return args;
}

export type PeriodRpcArgs = FilterArgs & {
  p_from: string;
  p_to: string;
  p_compare_from?: string;
  p_compare_to?: string;
  p_active_only: boolean;
};

export function periodRpcArgs(params: PerformancePeriodParams): PeriodRpcArgs {
  const args: PeriodRpcArgs = {
    p_from: params.range.from,
    p_to: params.range.to,
    ...filterArgs(params),
    p_active_only: params.activeOnly ?? false,
  };
  if (isValidRange(params.compare)) {
    args.p_compare_from = params.compare.from;
    args.p_compare_to = params.compare.to;
  }
  return args;
}

export type SeriesRpcArgs = FilterArgs & {
  p_from: string;
  p_to: string;
  p_active_only: boolean;
  p_by_client: boolean;
};

export function seriesRpcArgs(params: PerformanceSeriesParams): SeriesRpcArgs {
  return {
    p_from: params.range.from,
    p_to: params.range.to,
    ...filterArgs(params),
    p_active_only: params.activeOnly ?? false,
    p_by_client: params.byClient ?? false,
  };
}

export type PipelineRpcArgs = FilterArgs & { p_from: string; p_to: string };

export function pipelineRpcArgs(params: PipelineSeriesParams): PipelineRpcArgs {
  return { p_from: params.range.from, p_to: params.range.to, ...filterArgs(params) };
}

/**
 * Stable, serializable cache-key part: sorted ids, defaults spelled out, so the
 * same filters in a different order share one cache entry.
 */
export function performanceKeyParams(args: PeriodRpcArgs | SeriesRpcArgs | PipelineRpcArgs) {
  const key: Record<string, string | boolean | string[]> = {};
  for (const [name, value] of Object.entries(args).sort(([a], [b]) => a.localeCompare(b))) {
    if (value !== undefined) key[name] = value as string | boolean | string[];
  }
  return key;
}

// --- Normalizers (PostgREST may return numeric as string) ---

type Raw = Record<string, unknown>;

export function toNumber(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function toInt(value: unknown) {
  return toNumber(value) ?? 0;
}

function metrics(row: Raw, prefix = ""): PerformanceMetrics {
  const out = {} as PerformanceMetrics;
  for (const key of METRIC_KEYS) out[key] = toNumber(row[`${prefix}${key}`]);
  return out;
}

function totals(row: Raw, prefix = ""): PerformanceTotals {
  return {
    ...metrics(row, prefix),
    report_count: toInt(row[`${prefix}report_count`]),
    covered_days: toInt(row[`${prefix}covered_days`]),
    covered_from: (row[`${prefix}covered_from`] as string | null) ?? null,
    covered_to: (row[`${prefix}covered_to`] as string | null) ?? null,
  };
}

export function periodCoverage(input: {
  days: number;
  coveredDays: number;
  clientsInScope: number;
  clientsWithData: number;
  coveredClientDays: number;
}): PeriodCoverage {
  const isEmpty = input.clientsWithData === 0;
  return {
    ...input,
    isEmpty,
    isPartial:
      !isEmpty &&
      (input.coveredDays < input.days ||
        input.coveredClientDays < input.clientsWithData * input.days),
  };
}

function dashboardPeriod(row: Raw, prefix: "" | "compare_", clientsInScope: number) {
  const value = (key: string) => toNumber(row[`${prefix}${key}`]);
  const period = {} as DashboardPeriod;
  for (const key of DASHBOARD_RESULT_KEYS) period[key] = value(key);
  for (const key of DASHBOARD_CLIENT_KEYS) period[key] = value(key);
  const rangeFrom = prefix ? row["compare_from"] : row["period_from"];
  const rangeTo = prefix ? row["compare_to"] : row["period_to"];
  period.range = { from: String(rangeFrom ?? ""), to: String(rangeTo ?? "") };
  period.asOf = (row[`${prefix}as_of`] as string | null | undefined) ?? null;
  period.reportCount = toInt(row[`${prefix}report_count`]);
  period.coverage = periodCoverage({
    days: toInt(prefix ? row["compare_days"] : row["period_days"]),
    coveredDays: toInt(row[`${prefix}covered_days`]),
    clientsInScope,
    clientsWithData: toInt(row[`${prefix}clients_with_data`]),
    coveredClientDays: toInt(row[`${prefix}covered_client_days`]),
  });
  return period;
}

/** The one row of management_dashboard -> { current, previous }. */
export function toManagementDashboard(row: Raw): ManagementDashboard {
  const clientsInScope = toInt(row["clients_in_scope"]);
  return {
    clientsInScope,
    current: dashboardPeriod(row, "", clientsInScope),
    previous: row["compare_from"] ? dashboardPeriod(row, "compare_", clientsInScope) : null,
  };
}

/** One row of performance_by_client. A client is partial when it reported on some days only. */
export function toClientPerformance(row: Raw): ClientPerformance {
  const days = toInt(row["period_days"]);
  const current = totals(row);
  const compareDays = toNumber(row["compare_days"]);
  const previous = compareDays === null ? null : totals(row, "compare_");
  return {
    client_id: String(row["client_id"]),
    current: {
      ...current,
      days,
      isPartial: hasPeriodData(current) && current.covered_days < days,
    },
    previous: previous && {
      ...previous,
      days: compareDays ?? 0,
      isPartial: hasPeriodData(previous) && previous.covered_days < (compareDays ?? 0),
    },
  };
}

export function toMetricSeriesPoint(row: Raw): MetricSeriesPoint {
  return {
    ...metrics(row),
    day: String(row["day"]),
    client_id: (row["client_id"] as string | null) ?? null,
    clients_with_data: toInt(row["clients_with_data"]),
  };
}

export function toPipelineSeriesPoint(row: Raw): PipelineSeriesPoint {
  const count = (key: string) => (row["has_data"] ? toNumber(row[key]) : null);
  return {
    day: String(row["day"]),
    has_data: Boolean(row["has_data"]),
    clients: count("clients"),
    in_pipeline: count("in_pipeline"),
    building: count("building"),
    onboarding: count("onboarding"),
    ads_live: count("ads_live"),
    paused: count("paused"),
    churned: count("churned"),
    vsl_recorded: count("vsl_recorded"),
    stage_counts: row["has_data"]
      ? ((row["stage_counts"] as Partial<Record<PipelineStage, number>> | null) ?? {})
      : null,
  };
}
