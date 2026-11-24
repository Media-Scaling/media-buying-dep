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
} from "./global-search-model.ts";
import type { SetupSummaryRow } from "../../features/operations/model/setup.ts";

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

const allSent = (clientId: string): SetupSummaryRow => ({
  client_id: clientId,
  intro_deck: "Sent",
  landing_ty_page: "Sent",
  vsl_script: "Approved",
  vsl_recorded: "Not started",
  ty_video: "Sent",
  emails: "Sent",
  ad_creatives: "In progress",
  iclosed: "Sent",
  ad_account: "Sent",
});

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
const assets = searchAssets([allSent("c1"), allSent("c2")], byId, "VSL script Extropy");
assert.deepEqual(
  assets.map((r) => [r.title, r.clientId, r.section]),
  [["VSL script", "c1", "assets"]],
);
assert.equal(searchAssets([allSent("c1")], byId, "extropy").length, 0);
assert.ok(searchAssets([allSent("c1"), allSent("c2")], byId, "vsl").length <= MAX_PER_GROUP);
assert.equal(searchAssets([allSent("c1")], byId, "extropy assets").length, MAX_PER_GROUP);

// Ad tests: hook, angle, campaign, ad set + client.
const tests: SearchAdTest[] = [
  {
    id: "t1",
    client_id: "c1",
    client_name: "John Doe",
    hook: "Stop losing leads",
    angle: "Fear",
    campaign: "Q4 Scale",
    ad_set: null,
    status: "Live",
  },
  {
    id: "t2",
    client_id: "c2",
    client_name: "Mary Roe",
    hook: null,
    angle: "Authority",
    campaign: null,
    ad_set: "Broad 25-54",
    status: "Idea",
  },
];
assert.deepEqual(
  searchAdTests(tests, byId, "q4 extropy").map((r) => [r.id, r.section]),
  [["ad-test:t1", "ad-tests"]],
);
assert.equal(searchAdTests(tests, byId, "broad")[0]?.title, "Authority");
assert.equal(searchAdTests(tests, byId, "acme")[0], undefined);

// Reports: client + period label, newest first.
const reports = [
  { id: "r1", client_id: "c1", period: "2026-11-01", period_end: "2026-11-23" },
  { id: "r2", client_id: "c1", period: "2026-10-01", period_end: "2026-10-31" },
];
assert.equal(reportLabel(reports[0]!, 2026), "Nov 1 to 23");
assert.deepEqual(
  searchReports(reports, byId, "Nov 1 to 23 extropy", 2026).map((r) => [r.id, r.section]),
  [["report:r1", "performance"]],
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
