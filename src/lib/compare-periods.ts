import { businessDate } from "./business-calendar.ts";

/**
 * Date ranges for the Overview / Reports period picker and its comparison.
 * Dates are calendar dates (YYYY-MM-DD, both ends inclusive) on the business
 * calendar, the same days the database uses (private.business_today()).
 */
export type DateRange = { from: string; to: string };

export type CurrentRangePreset =
  | "today"
  | "yesterday"
  | "last_7_days"
  | "last_30_days"
  | "month_to_date"
  | "last_month"
  | "year_to_date";

export const CURRENT_RANGE_PRESETS: ReadonlyArray<{ value: CurrentRangePreset; label: string }> = [
  { value: "today", label: "Today" },
  { value: "yesterday", label: "Yesterday" },
  { value: "last_7_days", label: "Last 7 days" },
  { value: "last_30_days", label: "Last 30 days" },
  { value: "month_to_date", label: "Month to date" },
  { value: "last_month", label: "Last month" },
  { value: "year_to_date", label: "Year to date" },
];

export type ComparePreset =
  "previous_period" | "previous_year" | "previous_month" | "custom" | "none";

export const COMPARE_PRESETS: ReadonlyArray<{ value: ComparePreset; label: string }> = [
  { value: "previous_period", label: "Previous period" },
  { value: "previous_year", label: "Same period last year" },
  { value: "previous_month", label: "Previous full month" },
  { value: "custom", label: "Custom range" },
  { value: "none", label: "No comparison" },
];

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

/** True for a real YYYY-MM-DD date. */
export function isDateValue(value: string) {
  if (!DATE_PATTERN.test(value)) return false;
  const date = parse(value);
  return !Number.isNaN(date.getTime()) && format(date) === value;
}

/** True when both ends are real dates and `to` is not before `from`. */
export function isValidRange(range: DateRange | null | undefined): range is DateRange {
  return Boolean(
    range && isDateValue(range.from) && isDateValue(range.to) && range.to >= range.from,
  );
}

/** Days in the range, both ends included. */
export function rangeDays(range: DateRange) {
  return dayNumber(range.to) - dayNumber(range.from) + 1;
}

/** The range a preset means on the business calendar at `now`. Ranges end today. */
export function currentRange(preset: CurrentRangePreset, now: Date = new Date()): DateRange {
  const today = businessDate(now);
  switch (preset) {
    case "today":
      return { from: today, to: today };
    case "yesterday": {
      const day = addDays(today, -1);
      return { from: day, to: day };
    }
    case "last_7_days":
      return { from: addDays(today, -6), to: today };
    case "last_30_days":
      return { from: addDays(today, -29), to: today };
    case "month_to_date":
      return { from: monthStart(today), to: today };
    case "last_month":
      return fullMonth(addMonths(monthStart(today), -1));
    case "year_to_date":
      return { from: `${today.slice(0, 4)}-01-01`, to: today };
  }
}

/**
 * The comparison range for `current`:
 * - previous_period: a full calendar month compares with the full month before;
 *   a range that starts on the 1st and stays in one month (month to date)
 *   compares with the same days of the previous month (Nov 1-23 -> Oct 1-23,
 *   Mar 1-31 is a full month -> Feb 1-28, Mar 1-30 -> Feb 1-28); any other
 *   range compares with the same number of days immediately before it.
 * - previous_year: the same dates one year earlier (a full month maps to the
 *   full month; Feb 29 becomes Feb 28).
 * - previous_month: the full calendar month before the month `current` starts in.
 * - custom: `custom` when it is a valid range, otherwise null.
 * - none: null.
 */
export function comparisonRange(
  current: DateRange,
  preset: ComparePreset,
  custom?: DateRange | null,
): DateRange | null {
  if (!isValidRange(current)) return null;
  switch (preset) {
    case "none":
      return null;
    case "custom":
      return isValidRange(custom) ? { from: custom.from, to: custom.to } : null;
    case "previous_month":
      return fullMonth(addMonths(monthStart(current.from), -1));
    case "previous_year":
      if (isFullMonth(current)) return fullMonth(addMonths(monthStart(current.from), -12));
      return { from: addMonths(current.from, -12), to: addMonths(current.to, -12) };
    case "previous_period": {
      if (isFullMonth(current)) return fullMonth(addMonths(current.from, -1));
      if (isMonthToDateShape(current)) {
        const previousStart = addMonths(current.from, -1);
        const previousEnd = fullMonth(previousStart).to;
        const sameDay = `${previousStart.slice(0, 8)}${current.to.slice(8)}`;
        return {
          from: previousStart,
          to: isDateValue(sameDay) && sameDay < previousEnd ? sameDay : previousEnd,
        };
      }
      const to = addDays(current.from, -1);
      return { from: addDays(to, -(rangeDays(current) - 1)), to };
    }
  }
}

/** Exactly one calendar month, first to last day. */
export function isFullMonth(range: DateRange) {
  return range.from.endsWith("-01") && fullMonth(range.from).to === range.to;
}

/** Starts on the 1st and ends inside the same month. */
export function isMonthToDateShape(range: DateRange) {
  return range.from.endsWith("-01") && range.from.slice(0, 7) === range.to.slice(0, 7);
}

export type MetricChange = {
  /** current - previous, 2 decimals. */
  delta: number | null;
  /** Percent change vs previous, 1 decimal; null when previous is 0 or missing. */
  percent: number | null;
};

/** Change of one metric between the period and its comparison. */
export function metricChange(
  current: number | null | undefined,
  previous: number | null | undefined,
): MetricChange {
  if (current == null || previous == null) return { delta: null, percent: null };
  const delta = Math.round((current - previous) * 100) / 100;
  const percent =
    previous === 0 ? null : Math.round(((current - previous) / Math.abs(previous)) * 1000) / 10;
  return { delta, percent };
}

// --- date arithmetic on YYYY-MM-DD (UTC, no timezone shifts) ---

function parse(value: string) {
  return new Date(`${value}T00:00:00Z`);
}

function format(date: Date) {
  return date.toISOString().slice(0, 10);
}

function dayNumber(value: string) {
  return Math.round(parse(value).getTime() / 86_400_000);
}

export function addDays(value: string, days: number) {
  const date = parse(value);
  date.setUTCDate(date.getUTCDate() + days);
  return format(date);
}

/** Same day `months` later, clamped to the last day of the target month. */
export function addMonths(value: string, months: number) {
  const date = parse(value);
  const day = date.getUTCDate();
  date.setUTCDate(1);
  date.setUTCMonth(date.getUTCMonth() + months);
  const last = lastDayOfMonth(date.getUTCFullYear(), date.getUTCMonth());
  date.setUTCDate(Math.min(day, last));
  return format(date);
}

function monthStart(value: string) {
  return `${value.slice(0, 7)}-01`;
}

function fullMonth(dayInMonth: string): DateRange {
  const date = parse(dayInMonth);
  const year = date.getUTCFullYear();
  const month = date.getUTCMonth();
  const from = monthStart(dayInMonth);
  const to = format(new Date(Date.UTC(year, month, lastDayOfMonth(year, month))));
  return { from, to };
}

function lastDayOfMonth(year: number, month: number) {
  return new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
}
