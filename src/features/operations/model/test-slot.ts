import type { Database } from "@/integrations/supabase/types";
import { formatCurrency, formatInteger, formatRoasValue } from "../../../lib/format.ts";
import {
  formatIntegerTyping,
  formatMoneyTyping,
  formatUsDate,
  formatUsDateRange,
  formatUsInteger,
  formatUsMoney,
  parseUsDate,
  parseUsNumber,
} from "../../../lib/us-format.ts";

/**
 * Ad tests (migration 0017, DATA_MODEL section 15). A test is a reusable idea
 * (public.ad_tests); each execution is a run for exactly one client
 * (public.ad_test_runs); a test has at most one open run (status not
 * Winner/Loser). "Idea" is not stored: it is a test with no open run, as
 * public.ad_test_overview reports it. Pure code (no React, no Supabase), so it
 * runs under `node --experimental-strip-types`. Kept under the old "test slot"
 * module name until the screens are renamed.
 */
type Enums = Database["public"]["Enums"];

export const AD_TEST_STATUS = [
  "Idea",
  "Briefed",
  "In production",
  "Live",
  "Paused",
  "Winner",
  "Loser",
] as const;
export type AdTestStatus = Enums["ad_test_status"];

/** Statuses a run can have (never "Idea"). */
export const AD_TEST_RUN_STATUS = [
  "Briefed",
  "In production",
  "Live",
  "Paused",
  "Winner",
  "Loser",
] as const satisfies readonly AdTestStatus[];
export type AdTestRunStatus = (typeof AD_TEST_RUN_STATUS)[number];

/** Open run statuses, in pipeline order. */
export const AD_TEST_OPEN_STATUS = ["Briefed", "In production", "Live", "Paused"] as const;

export const AWARENESS_LEVELS = [
  "Unaware",
  "Problem aware",
  "Solution aware",
  "Product aware",
  "Most aware",
] as const;
export type AwarenessLevel = Enums["awareness_level"];

export const AD_FORMATS = ["Video", "Image", "Carousel"] as const;
export type AdFormat = Enums["ad_format"];

/** What the Ad tests list shows for a test. */
export type AdTestDisplayStatus = AdTestStatus | "Running elsewhere" | "Archived";

export const adTestStatusTone: Record<AdTestDisplayStatus, string> = {
  Idea: "bg-grey-soft text-muted-foreground",
  Briefed: "bg-info-soft text-info",
  "In production": "bg-violet-soft text-violet",
  Live: "bg-success-soft text-success",
  Paused: "bg-grey-soft text-muted-foreground",
  Winner: "bg-success-soft text-success",
  Loser: "bg-warning-soft text-warning",
  "Running elsewhere": "bg-info-soft text-info",
  Archived: "bg-grey-soft text-muted-foreground",
};

/** Filter options of the Ad tests list ("" = every test that is not archived). */
export const AD_TEST_STATUS_FILTERS = [
  "Idea",
  ...AD_TEST_OPEN_STATUS,
  "Archived",
] as const satisfies readonly AdTestDisplayStatus[];

export type AdTest = Database["public"]["Tables"]["ad_tests"]["Row"];
/** Kept for older imports. */
export type TestSlot = AdTest;
export type AdTestRun = Database["public"]["Tables"]["ad_test_runs"]["Row"];
export type AdTestRunUpdate = Database["public"]["Tables"]["ad_test_runs"]["Update"];
export type AdTestUpdate = Database["public"]["Tables"]["ad_tests"]["Update"];
/** A run with its client name (Ad tests page history). */
export type AdTestRunWithClient = AdTestRun & { client_name: string };
/** A run with its test (client profile). */
export type ClientAdTestRun = AdTestRun & { test: AdTest };

type OverviewRow = Database["public"]["Views"]["ad_test_overview"]["Row"];
const OVERVIEW_COUNTS = [
  "run_count",
  "finished_run_count",
  "winner_count",
  "loser_count",
  "client_count",
] as const;
type OverviewCount = (typeof OVERVIEW_COUNTS)[number];

/** One row of ad_test_overview with the non-null keys and counts the screens rely on. */
export type AdTestOverview = Omit<
  OverviewRow,
  "test_id" | "angle" | "is_archived" | "is_running" | OverviewCount
> & {
  test_id: string;
  angle: string;
  is_archived: boolean;
  is_running: boolean;
} & Record<OverviewCount, number>;

/** View columns are all nullable in the generated types; null test_id rows are dropped. */
export function toAdTestOverview(row: OverviewRow): AdTestOverview | null {
  if (!row.test_id) return null;
  const counts = Object.fromEntries(
    OVERVIEW_COUNTS.map((key) => [key, Number(row[key] ?? 0)]),
  ) as Record<OverviewCount, number>;
  return {
    ...row,
    ...counts,
    test_id: row.test_id,
    angle: row.angle ?? "",
    is_archived: row.is_archived === true,
    is_running: row.is_running === true,
  };
}

export function isOpenRunStatus(status: AdTestStatus) {
  return status !== "Winner" && status !== "Loser" && status !== "Idea";
}

/** Archived first wins; then the open run's status; a run on a hidden client; else Idea. */
export function adTestDisplayStatus(
  test: Pick<AdTestOverview, "is_archived" | "is_running" | "status">,
): AdTestDisplayStatus {
  if (test.is_archived) return "Archived";
  if (test.status && test.status !== "Idea") return test.status;
  if (test.is_running) return "Running elsewhere";
  return "Idea";
}

/** Title of a test: the angle, else the hook. */
export function adTestTitle(test: { angle?: string | null; hook?: string | null }) {
  return test.angle?.trim() || test.hook?.trim() || "Untitled ad test";
}

/** Why "Start run" is unavailable, or null when the test can start. */
export function startRunBlockedReason(
  test: Pick<AdTestOverview, "is_archived" | "is_running" | "open_run_client_name">,
) {
  if (test.is_archived) return "Restore this test before starting it again.";
  if (!test.is_running) return null;
  return test.open_run_client_name
    ? `Running for ${test.open_run_client_name}. Finish that run (Winner or Loser) first.`
    : "Running for another client. That run must finish (Winner or Loser) first.";
}

export type AdTestFilters = {
  /** "" = every test that is not archived; otherwise one of AD_TEST_STATUS_FILTERS. */
  status: string;
  /** "" = any client; otherwise tests with a visible run for that client. */
  clientId: string;
  search: string;
};

export function filterAdTests(
  tests: readonly AdTestOverview[],
  runs: readonly Pick<AdTestRun, "test_id" | "client_id">[],
  filters: AdTestFilters,
) {
  const term = filters.search.trim().toLowerCase();
  const testsOfClient = filters.clientId
    ? new Set(runs.filter((run) => run.client_id === filters.clientId).map((run) => run.test_id))
    : null;
  return tests.filter((test) => {
    const status = adTestDisplayStatus(test);
    if (filters.status ? status !== filters.status : status === "Archived") return false;
    if (
      testsOfClient &&
      !testsOfClient.has(test.test_id) &&
      test.open_run_client_id !== filters.clientId
    ) {
      return false;
    }
    if (!term) return true;
    return [
      test.angle,
      test.hook,
      test.notes,
      test.open_run_client_name,
      test.open_run_campaign,
      test.last_finished_client_name,
    ].some((value) => value?.toLowerCase().includes(term));
  });
}

/** Open runs first, then the newest (start date, else creation). */
export function sortRuns<T extends Pick<AdTestRun, "status" | "start_date" | "created_at">>(
  runs: readonly T[],
) {
  const when = (run: T) => run.start_date ?? run.created_at.slice(0, 10);
  return [...runs].sort(
    (a, b) =>
      Number(isOpenRunStatus(b.status)) - Number(isOpenRunStatus(a.status)) ||
      when(b).localeCompare(when(a)) ||
      b.created_at.localeCompare(a.created_at),
  );
}

/** "Nov 10–20, 2026", "Since Nov 10, 2026", "Until Nov 20, 2026" or "No dates". */
export function runDateLabel(run: Pick<AdTestRun, "start_date" | "end_date">) {
  const { start_date: start, end_date: end } = run;
  if (start && end) return formatUsDateRange(start, end);
  if (start) return `Since ${formatUsDateRange(start, start)}`;
  if (end) return `Until ${formatUsDateRange(end, end)}`;
  return "No dates";
}

/** One line of totals for a run (client profile list). */
export function runTotalsLine(run: AdTestRun) {
  return [
    `Spend ${formatCurrency(run.spend)}`,
    `Leads ${formatInteger(run.leads)}`,
    `Booked ${formatInteger(run.booked_calls)}`,
    `Sales ${formatInteger(run.sales)}`,
    `CPL ${formatCurrency(run.cpl)}`,
    `ROAS ${formatRoasValue(run.roas)}`,
  ].join(" · ");
}

/** The idea fields of a test (create and edit). */
export type AdTestIdea = Pick<
  AdTest,
  "angle" | "hook" | "awareness_level" | "format" | "creative_link" | "notes"
>;

export function ideaFromTest(test: AdTestIdea): AdTestIdea {
  return {
    angle: test.angle,
    hook: test.hook,
    awareness_level: test.awareness_level,
    format: test.format,
    creative_link: test.creative_link,
    notes: test.notes,
  };
}

export const RUN_MONEY_FIELDS = [
  ["spend", "Spend"],
  ["revenue", "Revenue"],
] as const;
export const RUN_COUNT_FIELDS = [
  ["impressions", "Impressions"],
  ["clicks", "Clicks"],
  ["leads", "Leads"],
  ["booked_calls", "Booked calls"],
  ["sales", "Sales"],
] as const;
type RunMoneyKey = (typeof RUN_MONEY_FIELDS)[number][0];
type RunCountKey = (typeof RUN_COUNT_FIELDS)[number][0];

/** The editable run fields as typed text (US masks). */
export type RunDraft = {
  status: AdTestRunStatus;
  campaign: string;
  ad_set: string;
  start_date: string;
  end_date: string;
  notes: string;
} & Record<RunMoneyKey | RunCountKey, string>;

export function runDraftFromRun(run: AdTestRun): RunDraft {
  const draft = {
    status: run.status === "Idea" ? "Briefed" : run.status,
    campaign: run.campaign ?? "",
    ad_set: run.ad_set ?? "",
    start_date: run.start_date ? formatUsDate(run.start_date) : "",
    end_date: run.end_date ? formatUsDate(run.end_date) : "",
    notes: run.notes ?? "",
  } as RunDraft;
  for (const [key] of RUN_MONEY_FIELDS) {
    draft[key] = run[key] == null ? "" : formatUsMoney(Number(run[key]));
  }
  for (const [key] of RUN_COUNT_FIELDS) {
    draft[key] = run[key] == null ? "" : formatUsInteger(Number(run[key]));
  }
  return draft;
}

/** Masks for the typed number fields. */
export const RUN_FIELD_MASK = { money: formatMoneyTyping, count: formatIntegerTyping };

export type RunPatchResult = { ok: true; patch: AdTestRunUpdate } | { ok: false; error: string };

/** Reads the typed run fields back; dates must be real, the end on or after the start. */
export function runPatchFromDraft(draft: RunDraft): RunPatchResult {
  const dates: Record<"start_date" | "end_date", string | null> = {
    start_date: null,
    end_date: null,
  };
  for (const [key, label] of [
    ["start_date", "start date"],
    ["end_date", "end date"],
  ] as const) {
    const text = draft[key].trim();
    if (!text) continue;
    const iso = parseUsDate(text);
    if (!iso) return { ok: false, error: `Enter the ${label} as MM/DD/YYYY.` };
    dates[key] = iso;
  }
  if (dates.start_date && dates.end_date && dates.end_date < dates.start_date) {
    return { ok: false, error: "The end date must be on or after the start date." };
  }
  const patch: AdTestRunUpdate = {
    status: draft.status,
    campaign: draft.campaign.trim() || null,
    ad_set: draft.ad_set.trim() || null,
    notes: draft.notes.trim() || null,
    ...dates,
  };
  for (const [key, label] of [...RUN_MONEY_FIELDS, ...RUN_COUNT_FIELDS]) {
    const text = draft[key].trim();
    if (!text) {
      patch[key] = null;
      continue;
    }
    const value = parseUsNumber(text);
    if (value === null || value < 0) {
      return { ok: false, error: `${label} must be a number of 0 or more.` };
    }
    patch[key] = value;
  }
  return { ok: true, patch };
}

type DbError = { code?: string | null; message?: string | null } | null | undefined;

/**
 * A readable message for an ad test write error. The 0017 triggers and RPCs
 * already raise readable text for most rules; raw constraint and RLS messages
 * are replaced.
 */
export function adTestErrorMessage(error: DbError, fallback: string) {
  const message = error?.message?.trim() ?? "";
  const readable = message && !/violates|constraint|relation|policy|duplicate key/i.test(message);
  switch (error?.code) {
    case "23505":
      return readable
        ? message
        : "This ad test already has an open run. Finish it (Winner or Loser) first.";
    case "23514":
      if (readable) return message;
      if (/angle/i.test(message)) return "The angle cannot be blank.";
      if (/date_order/i.test(message)) return "The end date must be on or after the start date.";
      return "Numbers must be 0 or more.";
    case "23503":
      return "This test has runs, so it can't be deleted. Archive it instead.";
    case "42501":
      return readable && message.startsWith("You ")
        ? message
        : "You don't have permission to change ad tests for this client.";
    case "P0002":
      return readable ? message : "This ad test or client was not found.";
    default:
      return fallback;
  }
}
