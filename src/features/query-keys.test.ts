import { strict as assert } from "node:assert";
import { managementKeys } from "./management/query-keys.ts";
import { mediaBuyingKeys } from "./media-buying/query-keys.ts";
import { notificationKeys } from "./notifications/query-keys.ts";
import { operationsKeys } from "./operations/query-keys.ts";
import { stageRequirementKeys } from "./operations/stage-requirement-keys.ts";
import { clientPartnerKeys } from "./portfolio/client-partner-keys.ts";
import { closeModelKeys } from "./portfolio/close-model-keys.ts";
import { crmKeys } from "./portfolio/crm-keys.ts";
import { clientStatusKeys } from "./portfolio/client-status-keys.ts";
import { nicheKeys } from "./portfolio/niche-keys.ts";
import { portfolioKeys } from "./portfolio/query-keys.ts";
import { INVALIDATION_MAP, keysToInvalidate, queryKeys, type DataSource } from "./query-keys.ts";

const roots = Object.values(queryKeys).map((domain) => domain.all[0]);
assert.equal(new Set(roots).size, roots.length, "Every domain must own a distinct cache root");

assert.deepEqual(portfolioKeys.overview(), ["portfolio", "overview"]);
assert.deepEqual(portfolioKeys.client("client-1"), ["portfolio", "client", "client-1"]);
assert.deepEqual(portfolioKeys.assignmentHistory("client-1"), [
  "portfolio",
  "assignment-history",
  "client-1",
]);
assert.deepEqual(notificationKeys.list(true), ["notifications", "list", { unreadOnly: true }]);
assert.deepEqual(operationsKeys.clientAdTestRuns("client-1"), [
  "operations",
  "client-ad-test-runs",
  "client-1",
]);
assert.deepEqual(operationsKeys.adTestOverview(), ["operations", "ad-test-overview"]);
assert.deepEqual(operationsKeys.adTestRuns(), ["operations", "ad-test-runs"]);
assert.deepEqual(mediaBuyingKeys.reports("client-1"), ["media-buying", "reports", "client-1"]);

// Which screens refresh after which change. A key is covered when one of the
// invalidated roots is its prefix.
function covered(source: DataSource, key: readonly unknown[]) {
  return keysToInvalidate([source]).some((root) =>
    root.every((part, index) => key[index] === part),
  );
}

const screens = {
  overviewPipelineListAndGrid: portfolioKeys.overview(),
  clientPage: portfolioKeys.client("c1"),
  clientActivity: portfolioKeys.assignmentHistory("c1"),
  clientRequirementsTab: operationsKeys.clientRequirements("c1"),
  assetsGridCells: operationsKeys.requirementGrid(),
  requirementCatalog: stageRequirementKeys.all,
  adTests: operationsKeys.adTestOverview(),
  adTestRuns: operationsKeys.adTestRuns(),
  clientAdTests: operationsKeys.clientAdTestRuns("c1"),
  clientMonthToDate: mediaBuyingKeys.monthToDate("c1"),
  clientPerformance: mediaBuyingKeys.reports("c1"),
  statusCatalog: clientStatusKeys.all,
  clientPartnerList: clientPartnerKeys.all,
  nicheList: nicheKeys.all,
  closeModelList: closeModelKeys.all,
  crmList: crmKeys.all,
  team: managementKeys.team(),
  managementDashboard: mediaBuyingKeys.managementDashboard({
    p_from: "2026-11-01",
    p_to: "2026-11-23",
  }),
  periodByClient: mediaBuyingKeys.performanceByClient({ p_from: "2026-11-01", p_to: "2026-11-23" }),
  metricSeries: mediaBuyingKeys.performanceSeries({ p_from: "2026-11-01", p_to: "2026-11-23" }),
  pipelineSeries: portfolioKeys.pipelineSeries({ p_from: "2026-11-01", p_to: "2026-11-23" }),
};

// A requirement status change (client page, inspector or grid) must reach every
// screen that shows requirements or the client's stage (approving the last one
// moves the client to the next stage in the database).
for (const key of [
  screens.overviewPipelineListAndGrid,
  screens.clientPage,
  screens.clientActivity,
  screens.clientRequirementsTab,
  screens.assetsGridCells,
  screens.clientMonthToDate,
  screens.pipelineSeries,
]) {
  assert.ok(covered("client_requirements", key), `client_requirements -> ${key.join("/")}`);
}
assert.ok(
  !covered("client_requirements", screens.requirementCatalog),
  "a client's status change does not refetch the catalog",
);

// Catalog edits (add, rename, delete, reorder) change the grid columns, the
// client checklists and the stage counts.
for (const key of [
  screens.requirementCatalog,
  screens.overviewPipelineListAndGrid,
  screens.clientPage,
  screens.clientRequirementsTab,
  screens.assetsGridCells,
]) {
  assert.ok(covered("stage_requirements", key), `stage_requirements -> ${key.join("/")}`);
}

// Close model tags (0027) change which clients see and count a requirement:
// catalog tags, checklists, grid, client tabs and the stage counts.
for (const key of [
  stageRequirementKeys.closeModelTags(),
  operationsKeys.closeModelChecklists(),
  screens.overviewPipelineListAndGrid,
  screens.clientPage,
  screens.clientRequirementsTab,
  screens.assetsGridCells,
]) {
  assert.ok(
    covered("stage_requirement_close_models", key),
    `stage_requirement_close_models -> ${key.join("/")}`,
  );
}
// Checklist counts per close model follow clients, catalog and close model changes.
for (const source of ["clients", "stage_requirements", "close_models"] as const) {
  assert.ok(covered(source, operationsKeys.closeModelChecklists()), `${source} -> checklists`);
}
assert.ok(covered("stage_requirements", stageRequirementKeys.closeModelTags()));

// A client field change reaches the lists, the page, the grid and the reports.
for (const key of [
  screens.overviewPipelineListAndGrid,
  screens.clientPage,
  screens.clientActivity,
  screens.assetsGridCells,
  screens.clientMonthToDate,
]) {
  assert.ok(covered("clients", key), `clients -> ${key.join("/")}`);
}
// A launch date change (or a stage move that launches the client) refreshes the bell.
assert.deepEqual(portfolioKeys.overdueLaunches(), ["portfolio", "overdue-launches"]);
assert.ok(covered("clients", portfolioKeys.overdueLaunches()), "clients -> overdue launches");
assert.ok(covered("client_requirements", portfolioKeys.overdueLaunches()));

// Reports change the overview (month-to-date numbers live there too).
assert.ok(covered("performance_reports", screens.overviewPipelineListAndGrid));
assert.ok(covered("performance_reports", screens.clientMonthToDate));
assert.ok(covered("performance_reports", screens.clientPerformance));
// Ad tests change the client page counts and the Ad tests screen.
assert.ok(covered("ad_tests", screens.clientPage));
assert.ok(covered("ad_tests", screens.adTests));
// A run change (start, status, metrics, delete) reaches the Ad tests page, the
// client's Ad tests tab, its counts in client_overview and its activity history.
for (const key of [
  screens.adTests,
  screens.adTestRuns,
  screens.clientAdTests,
  screens.clientPage,
  screens.clientActivity,
  screens.overviewPipelineListAndGrid,
]) {
  assert.ok(covered("ad_test_runs", key), `ad_test_runs -> ${key.join("/")}`);
}
// Status catalog edits change names/colors everywhere.
for (const key of [
  screens.statusCatalog,
  screens.overviewPipelineListAndGrid,
  screens.clientMonthToDate,
]) {
  assert.ok(covered("client_statuses", key));
}
// Client Partner, niche, close model and CRM list edits (rename, archive, import)
// refresh the list itself and every screen that shows a client's value.
for (const [source, list] of [
  ["client_partners", screens.clientPartnerList],
  ["niches", screens.nicheList],
  ["close_models", screens.closeModelList],
  ["crms", screens.crmList],
] as const) {
  for (const key of [
    list,
    screens.overviewPipelineListAndGrid,
    screens.clientPage,
    screens.assetsGridCells,
    screens.clientMonthToDate,
  ]) {
    assert.ok(covered(source, key), `${source} -> ${key.join("/")}`);
  }
}
assert.ok(
  !covered("clients", screens.clientPartnerList),
  "client edits do not refetch the CP list",
);
assert.ok(!covered("clients", screens.closeModelList), "client edits do not refetch lists");
assert.ok(!covered("clients", screens.crmList), "client edits do not refetch lists");
assert.ok(covered("team", screens.team));
assert.ok(!covered("team", screens.clientMonthToDate), "team changes do not refetch reports");

// Period comparison, sparklines (0008) and the management dashboard (0015):
// saving a report refreshes them; a client change (CP, niche, pause, entering
// Onboarding) changes the scope and client counts; pipeline history follows
// client, requirement (VSL) and status changes.
for (const key of [screens.managementDashboard, screens.periodByClient, screens.metricSeries]) {
  for (const source of [
    "performance_reports",
    "clients",
    "client_statuses",
    "client_partners",
    "niches",
  ] as const) {
    assert.ok(covered(source, key), `${source} -> ${key.join("/")}`);
  }
}
for (const source of ["clients", "client_requirements", "client_statuses"] as const) {
  assert.ok(covered(source, screens.pipelineSeries), `${source} -> pipeline series`);
}

// Meta: a sync or event change refreshes the totals, the labels and the connection;
// a report or an Ad account ID change refreshes the labels and the connection too.
const metaKeys = [
  mediaBuyingKeys.metaStatus("c1"),
  mediaBuyingKeys.daySources("c1", { from: "2026-11-01", to: "2026-11-23" }),
  mediaBuyingKeys.metaPeriod({ from: "2026-11-01", to: "2026-11-23" }),
];
for (const source of ["meta", "clients", "performance_reports"] as const) {
  for (const key of metaKeys) assert.ok(covered(source, key), `${source} -> ${key[1]}`);
}
for (const key of [
  screens.managementDashboard,
  screens.periodByClient,
  screens.clientMonthToDate,
  screens.overviewPipelineListAndGrid,
]) {
  assert.ok(covered("meta", key), `meta -> ${key.join("/")}`);
}

// Roots are de-duplicated across sources.
const merged = keysToInvalidate(["clients", "client_requirements"]);
assert.equal(new Set(merged.map((key) => key.join("/"))).size, merged.length);
assert.ok(Object.keys(INVALIDATION_MAP).length >= 8);

console.log("domain query-key checks passed");
