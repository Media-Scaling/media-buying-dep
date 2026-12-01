import assert from "node:assert/strict";
import { canAccess } from "../../features/management/access-control.ts";
import type { UserRole } from "../../lib/am.ts";
import {
  getActiveNavigation,
  getNavigationItem,
  isTabActive,
  navigationLabel,
  NAVIGATION,
  visibleNavigation,
  visibleTabs,
} from "./app-navigation-config.ts";

const tabs = NAVIGATION.flatMap((item) => item.tabs);
const labels = [...NAVIGATION.map((item) => item.label), ...tabs.map((tab) => tab.label)];

// Structure: six flat sections, in the approved order (F5).
assert.deepEqual(
  NAVIGATION.map((item) => item.label),
  ["Overview", "Pipeline", "Clients", "Ad tests", "Reports", "Settings"],
  "The sidebar has six sections in the approved order",
);
assert.equal(new Set(NAVIGATION.map((item) => item.id)).size, NAVIGATION.length);
assert.equal(
  new Set(NAVIGATION.map((item) => item.icon)).size,
  NAVIGATION.length,
  "Every section has its own icon",
);
assert.ok(
  NAVIGATION.every((item) => item.tabs.length > 0),
  "Every section has at least one screen",
);
assert.equal(new Set(tabs.map((tab) => tab.to)).size, tabs.length, "No route is listed twice");
assert.ok(!labels.some((label) => /roadmap|soon/i.test(label)), "No roadmap placeholders");
assert.ok(!labels.some((label) => /\bAM\b|account manager/i.test(label)), "No AM wording");

// Tabs and the capability of each screen (the same one its route guard checks).
const tabMap = (id: Parameters<typeof getNavigationItem>[0]) =>
  getNavigationItem(id).tabs.map((tab) => [tab.label, tab.to, tab.capability]);

assert.deepEqual(tabMap("overview"), [["Overview", "/dashboard", "dashboard.view"]]);
assert.deepEqual(tabMap("pipeline"), [
  ["Board", "/pipeline", "portfolio.view"],
  ["Queue", "/operation", "operations.view"],
]);
assert.deepEqual(tabMap("clients"), [
  ["List", "/clients", "portfolio.view"],
  ["Assets", "/setup", "setup.view"],
]);
assert.deepEqual(tabMap("ad-tests"), [["Ad tests", "/test-slots", "test_slots.view"]]);
assert.deepEqual(tabMap("reports"), [
  ["Clients", "/reports", "reports.portfolio"],
  ["Team", "/team-performance", "reports.team"],
]);
assert.deepEqual(tabMap("settings"), [
  ["Team & access", "/team", "team.manage"],
  ["Stage requirements", "/stage-requirements", "process.manage"],
  ["Client statuses", "/client-statuses", "process.manage"],
  ["Client lists", "/client-lists", "process.manage"],
]);

// Active section for every screen, including the paths under /clients.
const activeCases: Array<[string, string]> = [
  ["/dashboard", "overview"],
  ["/pipeline", "pipeline"],
  ["/operation", "pipeline"],
  ["/clients", "clients"],
  ["/clients/123", "clients"],
  ["/clients/new", "clients"],
  ["/clients/import", "clients"],
  ["/setup", "clients"],
  ["/test-slots", "ad-tests"],
  ["/reports", "reports"],
  ["/team-performance", "reports"],
  ["/team", "settings"],
  ["/stage-requirements", "settings"],
  ["/client-statuses", "settings"],
  ["/client-lists", "settings"],
];
for (const [pathname, id] of activeCases) {
  assert.equal(getActiveNavigation(pathname)?.id, id, `${pathname} belongs to ${id}`);
}
for (const tab of tabs) {
  assert.ok(
    activeCases.some(([pathname]) => pathname === tab.to),
    `Active mapping is tested for ${tab.to}`,
  );
}
assert.equal(getActiveNavigation("/not-a-route"), null);
assert.equal(getActiveNavigation("/clientsx"), null);
assert.equal(getActiveNavigation("/account"), null);
assert.equal(getActiveNavigation("/notifications"), null);

// A tab is active only on its own screen.
const clientsList = getNavigationItem("clients").tabs[0]!;
assert.ok(isTabActive("/clients", clientsList));
assert.ok(!isTabActive("/clients/123", clientsList));
assert.ok(!isTabActive("/setup", clientsList));

// Visibility per role.
const can = (role: UserRole) => (capability: Parameters<typeof canAccess>[1]) =>
  canAccess(role, capability);
const sidebar = (role: UserRole) =>
  visibleNavigation(can(role)).map(({ item, to }) => [item.label, to]);
const tabLabels = (role: UserRole, id: Parameters<typeof getNavigationItem>[0]) =>
  visibleTabs(getNavigationItem(id), can(role)).map((tab) => tab.label);

assert.deepEqual(sidebar("admin"), [
  ["Overview", "/dashboard"],
  ["Pipeline", "/pipeline"],
  ["Clients", "/clients"],
  ["Ad tests", "/test-slots"],
  ["Reports", "/reports"],
  ["Settings", "/team"],
]);
assert.deepEqual(sidebar("manager"), sidebar("admin"));
assert.deepEqual(tabLabels("manager", "reports"), ["Clients", "Team"]);
assert.deepEqual(tabLabels("manager", "settings"), [
  "Team & access",
  "Stage requirements",
  "Client statuses",
  "Client lists",
]);

assert.deepEqual(
  sidebar("account_manager"),
  [
    ["Overview", "/dashboard"],
    ["Pipeline", "/pipeline"],
    ["Clients", "/clients"],
    ["Ad tests", "/test-slots"],
    ["Reports", "/reports"],
  ],
  "Settings shows only to roles that can open one of its tabs",
);
assert.deepEqual(
  tabLabels("account_manager", "reports"),
  ["Clients"],
  "Team report is managers only",
);
assert.deepEqual(tabLabels("account_manager", "settings"), []);

assert.deepEqual(sidebar("viewer"), sidebar("account_manager"));

// Tech cannot open the board, the client list or the reports: their sections
// link to the first tab they can open, and Reports is hidden.
assert.deepEqual(sidebar("tech"), [
  ["Overview", "/dashboard"],
  ["Pipeline", "/operation"],
  ["Clients", "/setup"],
  ["Ad tests", "/test-slots"],
]);
assert.deepEqual(tabLabels("tech", "pipeline"), ["Queue"]);
assert.deepEqual(tabLabels("tech", "clients"), ["Assets"]);

assert.deepEqual(
  visibleNavigation(() => false),
  [],
  "A user without capabilities (no profile yet) sees nothing",
);

// Client Partners (no team access) see "My clients".
const clients = getNavigationItem("clients");
assert.equal(navigationLabel(clients, false), "My clients");
assert.equal(navigationLabel(clients, true), "Clients");
assert.equal(navigationLabel(getNavigationItem("reports"), false), "Reports");

console.log("navigation configuration tests passed");
