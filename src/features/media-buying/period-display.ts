import type { DateRange } from "../../lib/compare-periods.ts";
import { metricChange } from "../../lib/compare-periods.ts";
import { formatCurrency, formatDecimal } from "../../lib/format.ts";
import {
  PERFORMANCE_METRICS,
  type MetricKey,
  type PerformanceMetrics,
} from "./performance-model.ts";

/**
 * Presentation helpers for the period screens (Overview, Clients inspector,
 * Reports). They only format values the database already computed; the one
 * derived number here is the funnel step ratio (a division of two DB totals),
 * documented on `funnelSteps`.
 */

const MONTHS_SHORT = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];
const MONTHS_LONG = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

function parts(value: string) {
  return {
    year: Number(value.slice(0, 4)),
    month: Number(value.slice(5, 7)) - 1,
    day: Number(value.slice(8, 10)),
  };
}

function lastDayOfMonth(year: number, month: number) {
  return new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
}

/** "Oct 23" (with ", 2025" when the year is not `currentYear`). */
export function formatDayLabel(day: string, currentYear?: number) {
  const { year, month, day: date } = parts(day);
  const label = `${MONTHS_SHORT[month]} ${date}`;
  return currentYear !== undefined && year !== currentYear ? `${label}, ${year}` : label;
}

/**
 * Short label of a date range, as on the Compare button:
 * - one day: "Oct 23"
 * - a full calendar month: "October 2026"
 * - same month: "Oct 1 to 23"
 * - same year: "Oct 28 to Nov 3"
 * - across years: "Dec 28, 2025 to Jan 3, 2026"
 * A year is added to same-year ranges outside `currentYear` ("Nov 1 to 23, 2025").
 */
export function formatRangeLabel(range: DateRange, currentYear?: number) {
  const from = parts(range.from);
  const to = parts(range.to);
  if (range.from === range.to) return formatDayLabel(range.from, currentYear);
  const sameYear = from.year === to.year;
  const yearSuffix = currentYear !== undefined && to.year !== currentYear ? `, ${to.year}` : "";
  if (sameYear && from.month === to.month) {
    if (from.day === 1 && to.day === lastDayOfMonth(to.year, to.month)) {
      return `${MONTHS_LONG[from.month]} ${from.year}`;
    }
    return `${MONTHS_SHORT[from.month]} ${from.day} to ${to.day}${yearSuffix}`;
  }
  if (sameYear) {
    return `${MONTHS_SHORT[from.month]} ${from.day} to ${MONTHS_SHORT[to.month]} ${to.day}${yearSuffix}`;
  }
  return `${MONTHS_SHORT[from.month]} ${from.day}, ${from.year} to ${MONTHS_SHORT[to.month]} ${to.day}, ${to.year}`;
}

export type MetricFormat = "money" | "number" | "percent" | "ratio";
export type MetricBetter = "up" | "down" | "neutral";
export type ChangeTone = "positive" | "negative" | "neutral" | "none";

export type ChangeDisplay = {
  /** "▲ 12%", "▼ $4.10", "▲ 2.1 pts", "▲ 0.40x", "No change" or "—". */
  text: string;
  tone: ChangeTone;
  /** Screen-reader wording: "up 12%". */
  spoken: string;
};

function trimmedPercent(value: number) {
  return formatDecimal(value, { maximumFractionDigits: Math.abs(value) >= 10 ? 0 : 1 });
}

function formatAmount(value: number, format: MetricFormat) {
  switch (format) {
    case "money":
      return formatCurrency(value);
    case "percent":
      return `${formatDecimal(value, { maximumFractionDigits: 1 })} pts`;
    case "ratio":
      return `${formatDecimal(value, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}x`;
    default:
      return formatDecimal(value, { maximumFractionDigits: 1 });
  }
}

/**
 * How the change of one metric between two periods reads. Counts and money
 * show the percent change (the absolute change when the previous value is 0);
 * percentages show percentage points and ROAS the change in x. The tone
 * follows `better`: for "down" metrics (costs) a decrease is positive.
 */
export function describeChange({
  current,
  previous,
  format,
  better,
}: {
  current: number | null | undefined;
  previous: number | null | undefined;
  format: MetricFormat;
  better: MetricBetter;
}): ChangeDisplay {
  const change = metricChange(current, previous);
  if (change.delta === null) return { text: "—", tone: "none", spoken: "no comparison" };
  if (change.delta === 0) return { text: "No change", tone: "neutral", spoken: "no change" };

  const up = change.delta > 0;
  const arrow = up ? "▲" : "▼";
  const word = up ? "up" : "down";
  const amount =
    (format === "money" || format === "number") && change.percent !== null
      ? `${trimmedPercent(Math.abs(change.percent))}%`
      : formatAmount(Math.abs(change.delta), format);
  const tone: ChangeTone =
    better === "neutral" ? "neutral" : (better === "up") === up ? "positive" : "negative";
  return { text: `${arrow} ${amount}`, tone, spoken: `${word} ${amount}` };
}

/** Tailwind text color of a change tone. */
export const CHANGE_TONE_CLASS: Record<ChangeTone, string> = {
  positive: "text-success",
  negative: "text-destructive",
  neutral: "text-muted-foreground",
  none: "text-muted-foreground",
};

/** Formats one metric value by its PERFORMANCE_METRICS format. */
export function formatMetricValue(value: number | null | undefined, format: MetricFormat) {
  if (value === null || value === undefined || !Number.isFinite(value)) return "—";
  switch (format) {
    case "money":
      return Math.abs(value) >= 1000
        ? formatCurrency(Math.round(value)).replace(/\.00$/, "")
        : formatCurrency(value);
    case "percent":
      return `${formatDecimal(value, { maximumFractionDigits: 1 })}%`;
    case "ratio":
      return `${formatDecimal(value, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}x`;
    default:
      return formatDecimal(value, { maximumFractionDigits: 1 });
  }
}

export type FunnelStepKey = "connect" | "optIn" | "booked" | "close";

export type FunnelSteps = Record<FunnelStepKey, number | null>;

function stepPercent(numerator: number | null, denominator: number | null) {
  if (numerator === null || denominator === null || denominator <= 0) return null;
  return Math.round((numerator / denominator) * 1000) / 10;
}

/**
 * Conversion between consecutive funnel columns, as percentages (1 decimal):
 * - connect: connect_rate straight from the database (page views / clicks of
 *   the reports that have page views);
 * - optIn: leads / page views;
 * - booked: bookings / leads;
 * - close: sales / bookings.
 * The last three are presentation of the period totals the database returned
 * (a single division, null when a side is missing or the denominator is 0).
 * Like any ratio of totals, they read high when only some reports filled the
 * denominator field; the database's connect_rate rule avoids that for connect.
 */
export function funnelSteps(
  metrics: Pick<
    PerformanceMetrics,
    "connect_rate" | "page_views" | "leads" | "booked_calls" | "sales"
  >,
): FunnelSteps {
  return {
    connect: metrics.connect_rate,
    optIn: stepPercent(metrics.leads, metrics.page_views),
    booked: stepPercent(metrics.booked_calls, metrics.leads),
    close: stepPercent(metrics.sales, metrics.booked_calls),
  };
}

/**
 * Bar height (0 to 1) for the funnel chart. Funnel steps differ by orders of
 * magnitude, so a power scale keeps small steps visible; the exact values are
 * always printed above each bar.
 */
export function funnelBarScale(value: number | null, max: number) {
  if (value === null || value <= 0 || max <= 0) return 0;
  return Math.min(1, Math.pow(value / max, 0.4));
}

/** Display rules of one metric (label, format, which direction is better). */
export function metricInfo(key: MetricKey) {
  const info = PERFORMANCE_METRICS.find((metric) => metric.key === key);
  return info ?? { key, label: key, format: "number" as const, better: "neutral" as const };
}
