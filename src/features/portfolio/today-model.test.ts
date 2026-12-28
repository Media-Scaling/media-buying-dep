import assert from "node:assert/strict";
import { CP_FILTER_NONE } from "../../lib/am.ts";
import {
  buildTodayRows,
  filterTodayRows,
  formatDaysInStage,
  formatLastUpdate,
  isFiltered,
  isLongInStage,
  isStaleUpdate,
  NO_TODAY_FILTERS,
  openItemsByClient,
  stageCounts,
  TODAY_STAGES,
  toggleStage,
  type TodayOverview,
  type TodayRequirement,
} from "./today-model.ts";

function client(overrides: Partial<TodayOverview> = {}): TodayOverview {
  return {
    client_id: "c1",
    name: "Client",
    business: "Client Co",
    client_partner: "Andy",
    client_partner_id: "cp-andy",
    phase: "Build",
    in_pipeline: true,
    is_inactive: false,
    pipeline_column: "Build",
    stage_requirements_done: 0,
    stage_requirements_total: 0,
    days_in_stage: 3,
    days_since_update: 1,
    expected_launch_date: null,
    launched_on: null,
    launch_status: "no_date",
    days_overdue: 0,
    ...overrides,
  };
}

let nextId = 0;
function requirement(
  clientId: string,
  stage: TodayRequirement["stage_requirements"]["stage"],
  name: string,
  status: TodayRequirement["status"],
  applies = true,
): TodayRequirement {
  nextId += 1;
  return {
    id: `r${nextId}`,
    client_id: clientId,
    status,
    applies,
    stage_requirements: {
      id: `sr-${name}`,
      name,
      stage,
      sort_order: nextId,
      archived_at: null,
      created_at: "2026-11-01T00:00:00Z",
      updated_at: "2026-11-01T00:00:00Z",
    } as TodayRequirement["stage_requirements"],
  };
}

// Stage cards: the 7 delivery stages, in board order (no Paused card: Today is active only).
assert.deepEqual(TODAY_STAGES, [
  "Onboarding",
  "Build",
  "Approval",
  "Editing",
  "Go live",
  "Optimize",
  "Scale",
]);

// Open items: only the current stage, only what is not Approved, in catalog order.
const requirements = [
  requirement("bluefin", "Onboarding", "Ad account", "Not started"),
  requirement("bluefin", "Build", "Landing page", "In progress"),
  requirement("bluefin", "Build", "VSL script", "Sent"),
  requirement("bluefin", "Build", "Intro deck", "Approved"),
  requirement("bluefin", "Build", "Emails", "Not approved"),
  requirement("bluefin", "Approval", "Client sign-off", "Not started"),
  requirement("harbor", "Build", "VSL script", "Approved"),
  requirement("ghost", "Build", "Emails", "Not started"),
];
const bluefin = client({
  client_id: "bluefin",
  name: "Bluefin Health",
  client_partner: "Erick",
  client_partner_id: "cp-erick",
  stage_requirements_done: 1,
  stage_requirements_total: 4,
});
const open = openItemsByClient([bluefin], requirements);
assert.deepEqual(
  open.get("bluefin")?.map((item) => [item.name, item.status]),
  [
    ["Landing page", "In progress"],
    ["VSL script", "Sent"],
    ["Emails", "Not approved"],
  ],
);
assert.equal(open.has("ghost"), false, "Requirements of clients not on the board are ignored");

// Requirements that don't apply to the client's close model (0027) are never open items.
const scoped = openItemsByClient(
  [bluefin],
  [
    requirement("bluefin", "Build", "Product feed", "Not started", false),
    requirement("bluefin", "Build", "Landing page", "Sent"),
  ],
);
assert.deepEqual(
  scoped.get("bluefin")?.map((item) => item.name),
  ["Landing page"],
  "a hidden requirement is not open work",
);

const overview: TodayOverview[] = [
  client({
    client_id: "summit",
    name: "summit Legal",
    phase: "Approval",
    pipeline_column: "Approval",
  }),
  bluefin,
  client({
    client_id: "harbor",
    name: "Harbor Finance",
    stage_requirements_done: 1,
    stage_requirements_total: 1,
    days_since_update: 0,
  }),
  client({
    client_id: "lumen",
    name: "Lumen Dental",
    client_partner: null,
    client_partner_id: null,
    phase: "Build",
    pipeline_column: "Paused",
    is_inactive: true,
    stage_requirements_total: 0,
    days_in_stage: 30,
    days_since_update: 14,
  }),
  client({
    client_id: "gone",
    name: "Gone Co",
    in_pipeline: false,
    pipeline_column: null,
  }),
  client({
    client_id: "atlas",
    name: "Atlas Fitness",
    client_partner: null,
    client_partner_id: null,
    phase: "Onboarding",
    pipeline_column: "Onboarding",
  }),
  client({ client_id: "cedar", name: "Cedar Academy", days_in_stage: null }),
];
const rows = buildTodayRows(overview, requirements);

// Paused and churned clients are left out; sorted by stage order, then name (case-insensitive).
assert.deepEqual(
  rows.map((row) => [row.stage, row.name]),
  [
    ["Onboarding", "Atlas Fitness"],
    ["Build", "Bluefin Health"],
    ["Build", "Cedar Academy"],
    ["Build", "Harbor Finance"],
    ["Approval", "summit Legal"],
  ],
);

const byId = new Map(rows.map((row) => [row.clientId, row]));
assert.deepEqual(byId.get("bluefin")?.todo.kind, "open");
assert.deepEqual([byId.get("bluefin")?.done, byId.get("bluefin")?.total], [1, 4]);
assert.deepEqual(byId.get("harbor")?.todo, { kind: "all-approved" });
assert.deepEqual(byId.get("atlas")?.todo, { kind: "no-requirements" });
assert.equal(byId.has("lumen"), false, "Paused clients are not on Today");
assert.equal(byId.get("cedar")?.daysInStage, null);

// Filters: stage, Client Partner (incl. Unassigned), only open items.
const names = (filtered: typeof rows) => filtered.map((row) => row.name);
assert.equal(filterTodayRows(rows, NO_TODAY_FILTERS).length, rows.length);
assert.deepEqual(names(filterTodayRows(rows, { ...NO_TODAY_FILTERS, stage: "Build" })), [
  "Bluefin Health",
  "Cedar Academy",
  "Harbor Finance",
]);
assert.deepEqual(names(filterTodayRows(rows, { ...NO_TODAY_FILTERS, clientPartner: "cp-erick" })), [
  "Bluefin Health",
]);
assert.deepEqual(
  names(filterTodayRows(rows, { ...NO_TODAY_FILTERS, clientPartner: CP_FILTER_NONE })),
  ["Atlas Fitness"],
);
assert.deepEqual(names(filterTodayRows(rows, { ...NO_TODAY_FILTERS, openOnly: true })), [
  "Bluefin Health",
]);
assert.deepEqual(
  names(
    filterTodayRows(rows, { stage: "Approval", clientPartner: "", openOnly: true, launch: "" }),
  ),
  [],
);

// Stage counts follow the CP and open-only filters, not the stage filter.
const counts = (filters = NO_TODAY_FILTERS) =>
  Object.fromEntries(stageCounts(rows, filters).map(({ stage, count }) => [stage, count]));
assert.deepEqual(counts(), {
  Onboarding: 1,
  Build: 3,
  Approval: 1,
  Editing: 0,
  "Go live": 0,
  Optimize: 0,
  Scale: 0,
});
assert.deepEqual(counts({ ...NO_TODAY_FILTERS, stage: "Build" }), counts());
assert.equal(counts({ ...NO_TODAY_FILTERS, clientPartner: "cp-andy" })["Build"], 2);
assert.equal(counts({ ...NO_TODAY_FILTERS, openOnly: true })["Build"], 1);

// Clicking a stage card selects it; clicking it again clears it.
assert.equal(toggleStage("", "Build"), "Build");
assert.equal(toggleStage("Build", "Build"), "");
assert.equal(toggleStage("Build", "Scale"), "Scale");
assert.equal(isFiltered(NO_TODAY_FILTERS), false);
assert.equal(isFiltered({ ...NO_TODAY_FILTERS, openOnly: true }), true);

// Cell text and the amber thresholds.
assert.equal(formatDaysInStage(12), "12 days");
assert.equal(formatDaysInStage(1), "1 day");
assert.equal(formatDaysInStage(0), "0 days");
assert.equal(formatDaysInStage(null), null);
assert.equal(isLongInStage(14), false);
assert.equal(isLongInStage(15), true);
assert.equal(isLongInStage(null), false);
assert.equal(formatLastUpdate(0), "Today");
assert.equal(formatLastUpdate(3), "3d ago");
assert.equal(isStaleUpdate(6), false);
assert.equal(isStaleUpdate(7), true);

console.log("today model tests passed");

// The company is shown under the client name (not the Client Partner); blank reads as none.
{
  const [withCompany] = buildTodayRows([client({ business: "  Acme Inc  " })], []);
  assert.equal(withCompany?.business, "Acme Inc");
  const [withoutCompany] = buildTodayRows([client({ business: "   " })], []);
  assert.equal(withoutCompany?.business, null);
}

// Launch (0024): sort by expected date (earliest first), then launched, then no date;
// the Launch filter combines with the others and the stage cards follow it.
{
  const launchRows = buildTodayRows(
    [
      client({ client_id: "none", name: "No date", phase: "Build", pipeline_column: "Build" }),
      client({
        client_id: "live",
        name: "Live",
        phase: "Optimize",
        pipeline_column: "Optimize",
        launched_on: "2026-11-20",
        launch_status: "launched",
      }),
      client({
        client_id: "later",
        name: "Later",
        expected_launch_date: "2027-01-20",
        launch_status: "on_track",
      }),
      client({
        client_id: "soon",
        name: "Soon",
        phase: "Editing",
        pipeline_column: "Editing",
        expected_launch_date: "2026-12-10",
        launch_status: "on_track",
      }),
      client({
        client_id: "late",
        name: "Late",
        expected_launch_date: "2026-12-04",
        launch_status: "overdue",
        days_overdue: 3,
        client_partner_id: "cp-erick",
      }),
    ],
    [],
  );
  assert.deepEqual(
    launchRows.map((row) => row.clientId),
    ["late", "soon", "later", "live", "none"],
  );
  const today = "2026-12-07";
  const launchNames = (filters: Partial<typeof NO_TODAY_FILTERS>) =>
    filterTodayRows(launchRows, { ...NO_TODAY_FILTERS, ...filters }, today).map(
      (row) => row.clientId,
    );
  assert.deepEqual(launchNames({ launch: "overdue" }), ["late"]);
  assert.deepEqual(launchNames({ launch: "this_week" }), ["soon"]);
  assert.deepEqual(launchNames({ launch: "this_month" }), ["late", "soon"]);
  assert.deepEqual(launchNames({ launch: "no_date" }), ["none"]);
  assert.deepEqual(launchNames({ launch: "this_month", clientPartner: "cp-andy" }), ["soon"]);
  assert.deepEqual(launchNames({ launch: "this_month", stage: "Build" }), ["late"]);
  const launchCounts = Object.fromEntries(
    stageCounts(launchRows, { ...NO_TODAY_FILTERS, launch: "overdue" }, today).map(
      ({ stage, count }) => [stage, count],
    ),
  );
  assert.equal(launchCounts["Build"], 1);
  assert.equal(launchCounts["Editing"], 0);
  assert.equal(isFiltered({ ...NO_TODAY_FILTERS, launch: "no_date" }), true);
}
