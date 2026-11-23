import {
  COMPARE_PRESETS,
  comparisonRange,
  currentRange,
  isDateValue,
  type ComparePreset,
  type CurrentRangePreset,
  type DateRange,
} from "../../lib/compare-periods.ts";

/**
 * Period and filter state shared by Overview, Clients and Reports, kept in the
 * URL search params so links, reloads and the back button keep it:
 * `?period=month_to_date&compare=previous_period&cmpFrom=&cmpTo=&partner=<id>&niche=<id>`.
 * Defaults (month to date vs the previous period, no filters) are left out of
 * the URL.
 */
export type PeriodSearch = {
  period?: PeriodPreset | undefined;
  compare?: ComparePreset | undefined;
  /** Custom comparison range (compare=custom). */
  cmpFrom?: string | undefined;
  cmpTo?: string | undefined;
  /** client_partners.id, or CP_FILTER_NONE on screens that allow "Unassigned". */
  partner?: string | undefined;
  /** niches.id, or CP_FILTER_NONE on screens that allow "No niche". */
  niche?: string | undefined;
};

/** The ranges offered by the period segmented control. */
export const PERIOD_OPTIONS = [
  { value: "month_to_date", label: "Month" },
  { value: "last_30_days", label: "30 days" },
  { value: "last_month", label: "Last month" },
] as const satisfies ReadonlyArray<{ value: CurrentRangePreset; label: string }>;

export type PeriodPreset = (typeof PERIOD_OPTIONS)[number]["value"];

export const DEFAULT_PERIOD: PeriodPreset = "month_to_date";
export const DEFAULT_COMPARE: ComparePreset = "previous_period";

const PERIOD_VALUES = new Set<string>(PERIOD_OPTIONS.map((option) => option.value));
const COMPARE_VALUES = new Set<string>(COMPARE_PRESETS.map((option) => option.value));
const ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;

function text(value: unknown) {
  return typeof value === "string" ? value.trim() : "";
}

/** Keeps only valid values; anything else falls back to the default. */
export function parsePeriodSearch(search: Record<string, unknown>): PeriodSearch {
  const out: PeriodSearch = {};
  const period = text(search["period"]);
  if (PERIOD_VALUES.has(period) && period !== DEFAULT_PERIOD) out.period = period as PeriodPreset;
  const compare = text(search["compare"]);
  if (COMPARE_VALUES.has(compare) && compare !== DEFAULT_COMPARE) {
    out.compare = compare as ComparePreset;
  }
  if (out.compare === "custom") {
    const from = text(search["cmpFrom"]);
    const to = text(search["cmpTo"]);
    if (isDateValue(from)) out.cmpFrom = from;
    if (isDateValue(to)) out.cmpTo = to;
  }
  const partner = text(search["partner"]);
  if (ID_PATTERN.test(partner)) out.partner = partner;
  const niche = text(search["niche"]);
  if (ID_PATTERN.test(niche)) out.niche = niche;
  return out;
}

export type ResolvedPeriod = {
  period: PeriodPreset;
  range: DateRange;
  comparePreset: ComparePreset;
  /** null for "No comparison" or an incomplete custom range. */
  compare: DateRange | null;
  /** The custom range being edited (may be incomplete or invalid). */
  custom: { from: string; to: string };
  partner: string;
  niche: string;
};

/** The ranges the search params mean today on the business calendar. */
export function resolvePeriod(search: PeriodSearch, now: Date = new Date()): ResolvedPeriod {
  const period = search.period ?? DEFAULT_PERIOD;
  const comparePreset = search.compare ?? DEFAULT_COMPARE;
  const range = currentRange(period, now);
  const custom = { from: search.cmpFrom ?? "", to: search.cmpTo ?? "" };
  return {
    period,
    range,
    comparePreset,
    compare: comparisonRange(range, comparePreset, custom),
    custom,
    partner: search.partner ?? "",
    niche: search.niche ?? "",
  };
}

/**
 * Next search params after a change: merges the patch, drops defaults and
 * empty values, and clears the custom dates when leaving "Custom range".
 */
export function nextPeriodSearch<T extends Record<string, unknown>>(
  previous: T,
  patch: Partial<Record<keyof PeriodSearch, string | undefined>>,
): T {
  const merged: Record<string, unknown> = { ...previous, ...patch };
  if (merged["period"] === DEFAULT_PERIOD || !merged["period"]) delete merged["period"];
  if (merged["compare"] === DEFAULT_COMPARE || !merged["compare"]) delete merged["compare"];
  if (merged["compare"] !== "custom") {
    delete merged["cmpFrom"];
    delete merged["cmpTo"];
  }
  for (const key of ["cmpFrom", "cmpTo", "partner", "niche"]) {
    if (!merged[key]) delete merged[key];
  }
  return merged as T;
}
