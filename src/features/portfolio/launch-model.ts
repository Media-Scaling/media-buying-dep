import { businessDate } from "../../lib/business-calendar.ts";
import { formatUsDateRange } from "../../lib/us-format.ts";
import type { Tone } from "../../components/app/status-tone.ts";

/**
 * Client launch date (release "Client launch date", migration 0024): the
 * chips, the Ads launch filter and the launch sort of Today, Pipeline, the client
 * page and the bell. The status (launched, overdue, on track, no date) and the
 * days overdue come from client_overview; nothing here decides them. This file
 * only turns them into text, tones, a filter and an order, using the business
 * calendar's "today" for the "In N days" countdown and the week and month
 * windows. Pure, so tests run with `node --experimental-strip-types`.
 */

export const LAUNCH_STATUSES = ["launched", "overdue", "on_track", "no_date"] as const;
export type LaunchStatus = (typeof LAUNCH_STATUSES)[number];

/** The launch columns of a client_overview row. */
export type LaunchFields = {
  expected_launch_date: string | null;
  launched_on: string | null;
  launch_status: string | null;
  days_overdue: number | null;
};

/** Range the database accepts for clients.expected_launch_date (23514 otherwise). */
export const EXPECTED_LAUNCH_MIN = "2020-01-01";
export const EXPECTED_LAUNCH_MAX = "2099-12-31";
/**
 * Range the database accepts for clients.launched_on (0025). A future date is
 * allowed: ads scheduled to start later ("Ads scheduled").
 */
export const LAUNCHED_ON_MIN = "2020-01-01";
export const LAUNCHED_ON_MAX = "2099-12-31";

/** A launched client whose launched_on is after the business today. */
export function isLaunchScheduled(
  row: Pick<LaunchFields, "launched_on">,
  today: string = businessDate(),
) {
  return Boolean(row.launched_on && row.launched_on > today);
}

/** An on-track client launching within this many days shows "In N days" instead of the date. */
export const LAUNCH_SOON_DAYS = 30;

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

/**
 * The status the view computed. A missing or unknown value (a row patched
 * before the refetch, or a view without the columns) reads as "no_date".
 */
export function launchStatusOf(row: Pick<LaunchFields, "launch_status">): LaunchStatus {
  const value = row.launch_status;
  return (LAUNCH_STATUSES as readonly string[]).includes(value ?? "")
    ? (value as LaunchStatus)
    : "no_date";
}

function dayNumber(iso: string) {
  return Date.UTC(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)) - 1, Number(iso.slice(8, 10)));
}

/** Whole days from `from` to `to` (both YYYY-MM-DD); negative when `to` is earlier. */
export function daysBetween(from: string, to: string) {
  return Math.round((dayNumber(to) - dayNumber(from)) / 86_400_000);
}

function addDays(iso: string, days: number) {
  return new Date(dayNumber(iso) + days * 86_400_000).toISOString().slice(0, 10);
}

/** "Dec 4, 2026" (the year is left out with `withYear: false`); null for a missing date. */
export function formatLaunchDate(iso: string | null | undefined, { withYear = true } = {}) {
  if (!iso || !DATE_ONLY.test(iso)) return null;
  return formatUsDateRange(iso, iso, { withYear });
}

function plural(count: number, noun: string) {
  return `${count} ${noun}${count === 1 ? "" : "s"}`;
}

export type LaunchChip = { label: string; tone: Tone };

/**
 * The client page header chip: "Ads launch overdue by 3 days" (amber), "Ads launch
 * Jan 5, 2027" (blue), "Ads live since Dec 2, 2026" (green) or "No ads launch
 * date" (grey).
 */
export function headerLaunchChip(row: LaunchFields, today: string = businessDate()): LaunchChip {
  const status = launchStatusOf(row);
  if (status === "launched") {
    const date = formatLaunchDate(row.launched_on);
    if (date && isLaunchScheduled(row, today)) {
      return { label: `Ads scheduled ${date}`, tone: "green" };
    }
    return { label: date ? `Ads live since ${date}` : "Ads live", tone: "green" };
  }
  if (status === "overdue") {
    return {
      label: `Ads launch overdue by ${plural(Math.max(1, row.days_overdue ?? 1), "day")}`,
      tone: "amber",
    };
  }
  if (status === "on_track") {
    const date = formatLaunchDate(row.expected_launch_date);
    return { label: date ? `Ads launch ${date}` : "Ads launch date set", tone: "blue" };
  }
  return { label: "No ads launch date", tone: "grey" };
}

/** A list chip; `tone: null` = plain muted text ("Ads live"), not a chip. */
export type ListLaunchChip = { label: string; tone: Tone | null; title: string };

/**
 * Chip on a Today row or Pipeline card: "Overdue 3d" (amber), "Today",
 * "In 1 day" / "In 12 days" (blue, on track within LAUNCH_SOON_DAYS), the date
 * further out ("Feb 20", or "Feb 20, 2028" in another year), "No date" (grey)
 * and a muted "Ads live" (or "Ads scheduled Dec 15") for launched clients. `title` is the full sentence for
 * the tooltip and screen readers.
 */
export function listLaunchChip(row: LaunchFields, today: string = businessDate()): ListLaunchChip {
  const status = launchStatusOf(row);
  if (status === "launched") {
    const date = formatLaunchDate(row.launched_on);
    if (date && row.launched_on && isLaunchScheduled(row, today)) {
      const sameYear = row.launched_on.slice(0, 4) === today.slice(0, 4);
      const short = formatLaunchDate(row.launched_on, { withYear: !sameYear }) ?? date;
      return { label: `Ads scheduled ${short}`, tone: null, title: `Ads scheduled ${date}` };
    }
    return { label: "Ads live", tone: null, title: date ? `Ads live since ${date}` : "Ads live" };
  }
  if (status === "overdue") {
    const days = Math.max(1, row.days_overdue ?? 1);
    const date = formatLaunchDate(row.expected_launch_date);
    return {
      label: `Overdue ${days}d`,
      tone: "amber",
      title: `Ads launch overdue by ${plural(days, "day")}${date ? ` (expected ${date})` : ""}`,
    };
  }
  if (status === "on_track" && row.expected_launch_date) {
    const date = formatLaunchDate(row.expected_launch_date) ?? row.expected_launch_date;
    const days = daysBetween(today, row.expected_launch_date);
    const title = `Expected ads launch ${date}`;
    if (days <= 0) return { label: "Today", tone: "blue", title };
    if (days <= LAUNCH_SOON_DAYS)
      return { label: `In ${plural(days, "day")}`, tone: "blue", title };
    const sameYear = row.expected_launch_date.slice(0, 4) === today.slice(0, 4);
    return {
      label: formatLaunchDate(row.expected_launch_date, { withYear: !sameYear }) ?? date,
      tone: "blue",
      title,
    };
  }
  return { label: "No date", tone: "grey", title: "No ads launch date" };
}

export const LAUNCH_FILTERS = [
  ["", "All"],
  ["overdue", "Overdue"],
  ["this_week", "This week"],
  ["this_month", "This month"],
  ["no_date", "No date"],
] as const;

export type LaunchFilter = (typeof LAUNCH_FILTERS)[number][0];

/** Segmented-control options of the Ads launch filter. */
export const LAUNCH_FILTER_OPTIONS = LAUNCH_FILTERS.map(([value, label]) => ({ value, label }));

export function isLaunchFilter(value: string): value is LaunchFilter {
  return LAUNCH_FILTERS.some(([filter]) => filter === value);
}

/** Monday to Sunday (YYYY-MM-DD) of the business week that contains `today`. */
export function businessWeek(today: string) {
  const weekday = new Date(dayNumber(today)).getUTCDay(); // 0 = Sunday
  const start = addDays(today, -((weekday + 6) % 7));
  return { start, end: addDays(start, 6) };
}

/** First and last day (YYYY-MM-DD) of the calendar month that contains `today`. */
export function businessMonth(today: string) {
  const year = Number(today.slice(0, 4));
  const month = Number(today.slice(5, 7));
  const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const prefix = today.slice(0, 7);
  return { start: `${prefix}-01`, end: `${prefix}-${String(last).padStart(2, "0")}` };
}

/**
 * The Ads launch filter:
 * - Overdue: launch_status overdue.
 * - This week / This month: not launched (overdue or on track) with the
 *   expected date inside the current business week (Monday to Sunday) or
 *   calendar month, so a client due on Monday that slipped still shows on
 *   Wednesday.
 * - No date: launch_status no_date (launched clients never match it).
 */
export function matchesLaunchFilter(
  row: LaunchFields,
  filter: LaunchFilter,
  today: string = businessDate(),
) {
  if (!filter) return true;
  const status = launchStatusOf(row);
  if (filter === "overdue") return status === "overdue";
  if (filter === "no_date") return status === "no_date";
  if (status !== "overdue" && status !== "on_track") return false;
  const date = row.expected_launch_date;
  if (!date) return false;
  const window = filter === "this_week" ? businessWeek(today) : businessMonth(today);
  return date >= window.start && date <= window.end;
}

function launchRank(row: LaunchFields) {
  const status = launchStatusOf(row);
  if (status === "overdue" || status === "on_track") return row.expected_launch_date ? 0 : 2;
  return status === "launched" ? 1 : 2;
}

/**
 * Launch order: clients still to launch with an expected date first, earliest
 * date first (overdue ones lead); then launched clients; then clients with no
 * date. Ties return 0 so callers chain their own order (Array.sort is stable).
 */
export function compareByLaunch(a: LaunchFields, b: LaunchFields) {
  const rank = launchRank(a) - launchRank(b);
  if (rank !== 0) return rank;
  if (launchRank(a) === 0) {
    const left = a.expected_launch_date ?? "";
    const right = b.expected_launch_date ?? "";
    if (left !== right) return left < right ? -1 : 1;
  }
  return 0;
}

/** One overdue client of the signed-in Media Buyer (public.my_overdue_launches). */
export type OverdueLaunch = {
  client_id: string;
  name: string;
  business: string | null;
  phase: string | null;
  expected_launch_date: string | null;
  days_overdue: number;
};

/** "Acme Dental ads launch is overdue by 3 days" / "Expected ads launch Dec 4. Still in Build." */
export function overdueLaunchText(row: OverdueLaunch, today: string = businessDate()) {
  const who = row.business?.trim() || row.name;
  const days = Math.max(1, row.days_overdue);
  const date = row.expected_launch_date
    ? formatLaunchDate(row.expected_launch_date, {
        withYear: row.expected_launch_date.slice(0, 4) !== today.slice(0, 4),
      })
    : null;
  const parts = [
    date ? `Expected ads launch ${date}.` : null,
    row.phase ? `Still in ${row.phase}.` : null,
  ];
  return {
    title: `${who} ads launch is overdue by ${plural(days, "day")}`,
    body: parts.filter(Boolean).join(" "),
  };
}

/** Normalizes a my_overdue_launches row (every view column is nullable in the types). */
export function toOverdueLaunch(raw: {
  client_id: string | null;
  name: string | null;
  business: string | null;
  phase: string | null;
  expected_launch_date: string | null;
  days_overdue: number | null;
}): OverdueLaunch | null {
  if (!raw.client_id) return null;
  return {
    client_id: raw.client_id,
    name: raw.name ?? "Client",
    business: raw.business,
    phase: raw.phase,
    expected_launch_date: raw.expected_launch_date,
    days_overdue: Number(raw.days_overdue) || 0,
  };
}
