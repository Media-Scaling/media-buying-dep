import { strict as assert } from "node:assert";
import {
  adTestDisplayStatus,
  adTestErrorMessage,
  adTestTitle,
  filterAdTests,
  isOpenRunStatus,
  runDateLabel,
  runDraftFromRun,
  runPatchFromDraft,
  sortRuns,
  startRunBlockedReason,
  toAdTestOverview,
  type AdTestOverview,
  type AdTestRun,
} from "./test-slot.ts";

// ad_test_overview rows: nullable view columns become safe defaults.
const overviewRow = {
  test_id: "t1",
  angle: "Fear",
  is_archived: null,
  is_running: null,
  run_count: null,
  finished_run_count: 2,
  winner_count: 1,
  loser_count: 1,
  client_count: 1,
} as unknown as Parameters<typeof toAdTestOverview>[0];
const normalized = toAdTestOverview(overviewRow);
assert.ok(normalized);
assert.equal(normalized.is_archived, false);
assert.equal(normalized.is_running, false);
assert.equal(normalized.run_count, 0);
assert.equal(normalized.winner_count, 1);
assert.equal(
  toAdTestOverview({ ...overviewRow, test_id: null } as typeof overviewRow),
  null,
  "rows without a test id are dropped",
);

// Status shown for a test.
assert.equal(
  adTestDisplayStatus({ is_archived: false, is_running: false, status: "Idea" }),
  "Idea",
);
assert.equal(adTestDisplayStatus({ is_archived: false, is_running: true, status: "Live" }), "Live");
assert.equal(
  adTestDisplayStatus({ is_archived: false, is_running: true, status: null }),
  "Running elsewhere",
  "open run on a client the caller can't see",
);
assert.equal(
  adTestDisplayStatus({ is_archived: true, is_running: false, status: "Idea" }),
  "Archived",
);

assert.equal(adTestTitle({ angle: "  Fear ", hook: "Hook" }), "Fear");
assert.equal(adTestTitle({ angle: "", hook: "Hook" }), "Hook");
assert.equal(adTestTitle({}), "Untitled ad test");

assert.equal(isOpenRunStatus("Live"), true);
assert.equal(isOpenRunStatus("Winner"), false);
assert.equal(isOpenRunStatus("Loser"), false);

// Start run: blocked while running (naming the client) or archived.
const idle = { is_archived: false, is_running: false, open_run_client_name: null };
assert.equal(startRunBlockedReason(idle), null);
assert.match(
  startRunBlockedReason({ ...idle, is_running: true, open_run_client_name: "Acme" }) ?? "",
  /Running for Acme/,
);
assert.match(startRunBlockedReason({ ...idle, is_running: true }) ?? "", /another client/);
assert.match(startRunBlockedReason({ ...idle, is_archived: true }) ?? "", /Restore/);

// Filters: archived hidden by default, status, client (any visible run) and search.
function test(partial: Partial<AdTestOverview> & { test_id: string }): AdTestOverview {
  return {
    angle: partial.test_id,
    hook: null,
    notes: null,
    status: "Idea",
    is_archived: false,
    is_running: false,
    open_run_client_id: null,
    open_run_client_name: null,
    open_run_campaign: null,
    last_finished_client_name: null,
    ...partial,
  } as AdTestOverview;
}
const tests = [
  test({ test_id: "idea", angle: "Authority" }),
  test({
    test_id: "live",
    angle: "Fear",
    status: "Live",
    is_running: true,
    open_run_client_id: "c1",
    open_run_client_name: "Acme",
    open_run_campaign: "Q4 Scale",
  }),
  test({ test_id: "old", angle: "Old idea", is_archived: true }),
];
const runs = [
  { test_id: "live", client_id: "c1" },
  { test_id: "idea", client_id: "c2" },
];
const ids = (filters: Parameters<typeof filterAdTests>[2]) =>
  filterAdTests(tests, runs, filters).map((row) => row.test_id);
assert.deepEqual(ids({ status: "", clientId: "", search: "" }), ["idea", "live"]);
assert.deepEqual(ids({ status: "Archived", clientId: "", search: "" }), ["old"]);
assert.deepEqual(ids({ status: "Live", clientId: "", search: "" }), ["live"]);
assert.deepEqual(ids({ status: "Idea", clientId: "", search: "" }), ["idea"]);
assert.deepEqual(ids({ status: "", clientId: "c2", search: "" }), ["idea"], "past run on c2");
assert.deepEqual(ids({ status: "", clientId: "", search: "acme" }), ["live"]);
assert.deepEqual(ids({ status: "", clientId: "", search: "q4" }), ["live"]);

// Runs: open first, then newest.
function run(partial: Partial<AdTestRun> & { id: string }): AdTestRun {
  return {
    test_id: "t1",
    client_id: "c1",
    status: "Briefed",
    campaign: null,
    ad_set: null,
    start_date: null,
    end_date: null,
    spend: null,
    impressions: null,
    clicks: null,
    leads: null,
    booked_calls: null,
    sales: null,
    revenue: null,
    ctr: null,
    cpc: null,
    cpl: null,
    cost_per_booked_call: null,
    cost_per_sale: null,
    roas: null,
    notes: null,
    finished_at: null,
    created_by: null,
    created_at: "2026-11-01T10:00:00Z",
    updated_at: "2026-11-01T10:00:00Z",
    ...partial,
  };
}
assert.deepEqual(
  sortRuns([
    run({ id: "won-new", status: "Winner", start_date: "2026-11-20" }),
    run({ id: "won-old", status: "Loser", start_date: "2026-10-01" }),
    run({ id: "open", status: "Live", start_date: "2026-09-01" }),
  ]).map((row) => row.id),
  ["open", "won-new", "won-old"],
);

assert.equal(runDateLabel({ start_date: "2026-11-10", end_date: "2026-11-20" }), "Nov 10–20, 2026");
assert.equal(runDateLabel({ start_date: "2026-11-10", end_date: null }), "Since Nov 10, 2026");
assert.equal(runDateLabel({ start_date: null, end_date: null }), "No dates");

// Run form: US masks in, numbers and ISO dates out.
const saved = run({
  id: "r1",
  status: "Live",
  campaign: "Q4",
  start_date: "2026-11-10",
  spend: 3100.5,
  impressions: 120000,
  leads: 42,
});
const draft = runDraftFromRun(saved);
assert.equal(draft.status, "Live");
assert.equal(draft.start_date, "11/10/2026");
assert.equal(draft.spend, "$3,100.50");
assert.equal(draft.impressions, "120,000");
assert.equal(draft.revenue, "");

const back = runPatchFromDraft({
  ...draft,
  end_date: "11/30/2026",
  revenue: "$9,000",
  ad_set: " ",
});
assert.ok(back.ok);
assert.deepEqual(back.patch, {
  status: "Live",
  campaign: "Q4",
  ad_set: null,
  notes: null,
  start_date: "2026-11-10",
  end_date: "2026-11-30",
  spend: 3100.5,
  revenue: 9000,
  impressions: 120000,
  clicks: null,
  leads: 42,
  booked_calls: null,
  sales: null,
});

const badDate = runPatchFromDraft({ ...draft, end_date: "13/40/2026" });
assert.deepEqual(badDate, { ok: false, error: "Enter the end date as MM/DD/YYYY." });
const reversed = runPatchFromDraft({ ...draft, end_date: "11/01/2026" });
assert.deepEqual(reversed, {
  ok: false,
  error: "The end date must be on or after the start date.",
});

// Error codes from 0017 become readable messages.
const openElsewhere =
  'This ad test already has an open run for "Acme". Finish it (Winner or Loser) first.';
assert.equal(adTestErrorMessage({ code: "23505", message: openElsewhere }, "x"), openElsewhere);
assert.match(
  adTestErrorMessage(
    {
      code: "23505",
      message: 'duplicate key value violates unique constraint "ad_test_runs_one_open_per_test"',
    },
    "x",
  ),
  /already has an open run/,
);
assert.equal(
  adTestErrorMessage(
    { code: "23514", message: "This ad test is archived. Restore it before starting it again." },
    "x",
  ),
  "This ad test is archived. Restore it before starting it again.",
);
assert.equal(
  adTestErrorMessage(
    {
      code: "23514",
      message:
        'new row for relation "ad_tests" violates check constraint "ad_tests_angle_not_blank"',
    },
    "x",
  ),
  "The angle cannot be blank.",
);
assert.equal(
  adTestErrorMessage(
    {
      code: "42501",
      message: 'new row violates row-level security policy for table "ad_test_runs"',
    },
    "x",
  ),
  "You don't have permission to change ad tests for this client.",
);
assert.equal(
  adTestErrorMessage({ code: "42501", message: "You cannot start ad tests for this client." }, "x"),
  "You cannot start ad tests for this client.",
);
assert.equal(
  adTestErrorMessage({ code: "P0002", message: "Client not found." }, "x"),
  "Client not found.",
);
assert.match(adTestErrorMessage({ code: "23503", message: "fk" }, "x"), /Archive it instead/);
assert.equal(adTestErrorMessage({ code: "08006", message: "network" }, "Try again."), "Try again.");
assert.equal(adTestErrorMessage(null, "Try again."), "Try again.");

console.log("ad test model checks passed");
