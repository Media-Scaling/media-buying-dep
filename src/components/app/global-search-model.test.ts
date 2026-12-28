import assert from "node:assert/strict";
import {
  MAX_PER_GROUP,
  reportLabel,
  searchAdTests,
  searchAssets,
  searchClients,
  searchReports,
  type SearchAdTest,
  type SearchClient,
  type SearchRequirement,
} from "./global-search-model.ts";

const clients: SearchClient[] = [
  {
    client_id: "c1",
    name: "John Doe",
    business: "Extropy",
    client_partner: "Ana",
    niche_name: "Health",
    is_inactive: false,
    status_name: "Active",
  },
  {
    client_id: "c2",
    name: "Mary Roe",
    business: "Acme Finance",
    client_partner: null,
    niche_name: "Finance",
    is_inactive: true,
    status_name: "Churn",
  },
];
const byId = new Map(clients.map((client) => [client.client_id, client]));

// Requirements of every stage, as loaded from client_requirements + stage_requirements.
const REQUIREMENTS = [
  ["Onboarding", "Ad account", "Sent"],
  ["Onboarding", "iClosed", "Sent"],
  ["Build", "Intro deck", "Sent"],
  ["Build", "Landing + TY page", "Sent"],
  ["Build", "VSL script", "Approved"],
  ["Build", "Emails", "Sent"],
  ["Editing", "VSL recorded", "Not started"],
  ["Editing", "TY video", "Sent"],
  ["Editing", "Ad creatives", "In progress"],
] as const;
const allSent = (clientId: string): SearchRequirement[] =>
  REQUIREMENTS.map(([stage, name, status], index) => ({
    id: `${clientId}-r${index}`,
    client_id: clientId,
    status,
    applies: true,
    stage_requirements: { name, stage, sort_order: (index + 1) * 10 },
  }));

// Clients: name, business, CP and niche, accent-insensitive, inactive last.
assert.deepEqual(
  searchClients(clients, "extropy").map((r) => r.clientId),
  ["c1"],
);
assert.deepEqual(
  searchClients(clients, "health").map((r) => r.clientId),
  ["c1"],
);
assert.equal(searchClients(clients, "  ").length, 0);
assert.equal(searchClients(clients, "acme")[0]?.badge, "Churn");

// Assets: label + client name; a bare client name lists no assets.
const assets = searchAssets([...allSent("c1"), ...allSent("c2")], byId, "VSL script Extropy");
assert.deepEqual(
  assets.map((r) => [r.title, r.clientId, r.section]),
  [["VSL script", "c1", "requirements"]],
);
assert.equal(searchAssets(allSent("c1"), byId, "extropy").length, 0);
assert.ok(searchAssets([...allSent("c1"), ...allSent("c2")], byId, "vsl").length <= MAX_PER_GROUP);
assert.equal(searchAssets(allSent("c1"), byId, "extropy assets").length, MAX_PER_GROUP);
// A stage name lists that stage's requirements in their order, with the stage in the detail.
// Requirements that don't apply to the client's close model (0027) are not listed.
assert.equal(
  searchAssets(
    allSent("c1").map((row) => ({ ...row, applies: false })),
    byId,
    "VSL script",
  ).length,
  0,
);
const onboarding = searchAssets(allSent("c1"), byId, "onboarding");
assert.deepEqual(
  onboarding.map((r) => [r.title, r.detail, r.badge]),
  [
    ["Ad account", "Extropy · Onboarding", "Sent"],
    ["iClosed", "Extropy · Onboarding", "Sent"],
  ],
);
assert.equal(onboarding[0]?.id, "asset:c1-r0");

// Ad tests: angle, hook, open run campaign / ad set + the client running it.
const testBase = {
  status: null,
  is_archived: false,
  is_running: false,
  open_run_client_id: null,
  open_run_client_name: null,
  open_run_campaign: null,
  open_run_ad_set: null,
  last_finished_client_name: null,
} satisfies Partial<SearchAdTest>;
const tests: SearchAdTest[] = [
  {
    ...testBase,
    test_id: "t1",
    angle: "Fear",
    hook: "Stop losing leads",
    status: "Live",
    is_running: true,
    open_run_client_id: "c1",
    open_run_client_name: "John Doe",
    open_run_campaign: "Q4 Scale",
  },
  {
    ...testBase,
    test_id: "t2",
    angle: "Authority",
    hook: null,
    status: "Idea",
    last_finished_client_name: "Mary Roe",
  },
  { ...testBase, test_id: "t3", angle: "Broad appeal", hook: null, is_archived: true },
];
assert.deepEqual(
  searchAdTests(tests, byId, "q4 extropy").map((r) => [r.id, r.testId, r.clientId, r.badge]),
  [["ad-test:t1", "t1", null, "Live"]],
);
assert.equal(searchAdTests(tests, byId, "fear")[0]?.detail, "Extropy · Stop losing leads");
// Archived tests rank last.
assert.deepEqual(
  searchAdTests(tests, byId, "tests").map((r) => [r.title, r.badge]),
  [
    ["Authority", "Idea"],
    ["Fear", "Live"],
    ["Broad appeal", "Archived"],
  ],
);
assert.equal(searchAdTests(tests, byId, "acme")[0], undefined);

// Reports: client + period label, newest first.
const reports = [
  { id: "r1", client_id: "c1", period: "2026-11-01", period_end: "2026-11-23" },
  { id: "r2", client_id: "c1", period: "2026-10-01", period_end: "2026-10-31" },
];
assert.equal(reportLabel(reports[0]!, 2026), "Nov 1 to 23");
assert.deepEqual(
  searchReports(reports, byId, "Nov 1 to 23 extropy", 2026).map((r) => [r.id, r.section]),
  [["report:r1", "results"]],
);
assert.deepEqual(
  searchReports(reports, byId, "extropy report", 2026).map((r) => r.id),
  ["r1", "r2"].map((id) => `report:${id}`),
);
assert.deepEqual(
  searchReports(reports, byId, "october", 2026).map((r) => r.title),
  ["October 2026"],
);
assert.equal(searchReports(reports, byId, "extropy", 2026).length, 0);

console.log("global-search-model: ok");
