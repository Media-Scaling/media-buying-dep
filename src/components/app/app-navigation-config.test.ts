import assert from "node:assert/strict";
import type { UserRole } from "../../lib/am.ts";
import {
  getActiveNavigation,
  getNavigationEntry,
  isLinkActive,
  NAVIGATION,
  navigationLinks,
  roleAccess,
  visibleNavigation,
  type NavigationEntryId,
} from "./app-navigation-config.ts";

const links = navigationLinks().map(({ link }) => link);
const labels = [...NAVIGATION.map((entry) => entry.label), ...links.map((link) => link.label)];

// Structure: Today, three menus with submenus and Ad tests, in the approved order (C21).
assert.deepEqual(
  NAVIGATION.map((entry) => [entry.label, entry.kind]),
  [
    ["Today", "link"],
    ["Clients", "group"],
    ["Ad tests", "link"],
    ["Reports", "group"],
    ["Settings", "group"],
  ],
  "The sidebar has five entries in the approved order",
);
assert.equal(new Set(NAVIGATION.map((entry) => entry.id)).size, NAVIGATION.length);
assert.equal(
  new Set(NAVIGATION.map((entry) => entry.icon)).size,
  NAVIGATION.length,
  "Every entry has its own icon",
);
assert.ok(
  NAVIGATION.every((entry) => entry.kind === "link" || entry.children.length > 0),
  "Every menu has at least one screen",
);
assert.equal(new Set(links.map((link) => link.to)).size, links.length, "No route is listed twice");
assert.ok(!links.some((link) => link.to === ("/operation" as string)), "The Queue is retired");
assert.ok(!labels.some((label) => /queue/i.test(label)), "No Queue entry");
assert.ok(!labels.some((label) => /roadmap|soon/i.test(label)), "No roadmap placeholders");
assert.ok(!labels.some((label) => /\bAM\b|account manager/i.test(label)), "No AM wording");

// Submenus and the capability of each screen (the same one its route guard checks).
const childMap = (id: NavigationEntryId) => {
  const entry = getNavigationEntry(id);
  assert.equal(entry.kind, "group", `${id} is a menu`);
  return entry.kind === "group"
    ? entry.children.map((link) => [link.label, link.to, link.capability, link.write ?? false])
    : [];
};
const leaf = (id: NavigationEntryId) => {
  const entry = getNavigationEntry(id);
  assert.equal(entry.kind, "link", `${id} is a top-level link`);
  return entry.kind === "link" ? [entry.label, entry.to, entry.capability] : [];
};

assert.deepEqual(leaf("today"), ["Today", "/today", "portfolio.view"]);
assert.deepEqual(childMap("clients"), [
  ["Pipeline", "/pipeline", "portfolio.view", false],
  ["All clients", "/clients", "portfolio.view", false],
  ["Requirements", "/setup", "setup.view", false],
  ["Add client", "/clients/new", "clients.create", false],
]);
assert.deepEqual(leaf("ad-tests"), ["Ad tests", "/test-slots", "test_slots.view"]);
assert.deepEqual(childMap("reports"), [
  ["Overview", "/dashboard", "dashboard.view", false],
  ["By client", "/reports", "reports.portfolio", false],
  ["By Media Buyer", "/team-performance", "reports.team", false],
]);
assert.deepEqual(childMap("settings"), [
  ["Team & access", "/team", "team.manage", false],
  ["Stage requirements", "/stage-requirements", "process.manage", false],
  ["Client statuses", "/client-statuses", "process.manage", false],
  ["Client lists", "/client-lists", "process.manage", false],
]);

// Active entry and screen for every path, including the paths under /clients.
const activeCases: Array<[string, NavigationEntryId, string]> = [
  ["/today", "today", "Today"],
  ["/pipeline", "clients", "Pipeline"],
  ["/clients", "clients", "All clients"],
  ["/clients/123", "clients", "All clients"],
  ["/clients/0b6f3c1e-1111-4a2b-9c3d-123456789abc", "clients", "All clients"],
  ["/setup", "clients", "Requirements"],
  ["/clients/new", "clients", "Add client"],
  ["/clients/import", "clients", "Add client"],
  ["/test-slots", "ad-tests", "Ad tests"],
  ["/dashboard", "reports", "Overview"],
  ["/reports", "reports", "By client"],
  ["/team-performance", "reports", "By Media Buyer"],
  ["/team", "settings", "Team & access"],
  ["/stage-requirements", "settings", "Stage requirements"],
  ["/client-statuses", "settings", "Client statuses"],
  ["/client-lists", "settings", "Client lists"],
];
for (const [pathname, id, label] of activeCases) {
  const active = getActiveNavigation(pathname);
  assert.equal(active?.entry.id, id, `${pathname} belongs to ${id}`);
  assert.equal(active?.link.label, label, `${pathname} highlights ${label}`);
}
for (const link of links) {
  assert.ok(
    activeCases.some(([pathname]) => pathname === link.to),
    `Active mapping is tested for ${link.to}`,
  );
}
// The Queue redirects to Today and is not part of the sidebar.
assert.equal(getActiveNavigation("/operation"), null);
assert.equal(getActiveNavigation("/not-a-route"), null);
assert.equal(getActiveNavigation("/clientsx"), null);
assert.equal(getActiveNavigation("/account"), null);
assert.equal(getActiveNavigation("/notifications"), null);
assert.equal(getActiveNavigation("/"), null);

// Only one screen is active at a time.
const allClients = links.find((link) => link.to === "/clients")!;
const addClient = links.find((link) => link.to === "/clients/new")!;
assert.ok(isLinkActive("/clients", allClients));
assert.ok(isLinkActive("/clients/123", allClients));
assert.ok(!isLinkActive("/clients/new", allClients));
assert.ok(!isLinkActive("/clients/import", allClients));
assert.ok(isLinkActive("/clients/import", addClient));
assert.ok(!isLinkActive("/setup", allClients));

// Visibility per role.
const sidebar = (role: UserRole) =>
  visibleNavigation(roleAccess(role)).map((visible) =>
    visible.kind === "link"
      ? visible.entry.label
      : [visible.entry.label, visible.children.map((link) => link.label)],
  );

const everything = [
  "Today",
  ["Clients", ["Pipeline", "All clients", "Requirements", "Add client"]],
  "Ad tests",
  ["Reports", ["Overview", "By client", "By Media Buyer"]],
  ["Settings", ["Team & access", "Stage requirements", "Client statuses", "Client lists"]],
];
assert.deepEqual(sidebar("admin"), everything, "Admins see everything, Settings included");

assert.deepEqual(
  sidebar("manager"),
  [
    "Today",
    ["Clients", ["Pipeline", "All clients", "Requirements", "Add client"]],
    "Ad tests",
    ["Reports", ["Overview", "By client", "By Media Buyer"]],
  ],
  "Settings (Team & access and the lists) is admin only",
);

assert.deepEqual(
  sidebar("media_buyer"),
  [
    "Today",
    ["Clients", ["Pipeline", "All clients", "Requirements", "Add client"]],
    "Ad tests",
    ["Reports", ["Overview", "By client", "By Media Buyer"]],
  ],
  "Media Buyers: By Media Buyer for their own row, no Settings",
);
assert.deepEqual(
  sidebar("client_partner"),
  [
    "Today",
    ["Clients", ["Pipeline", "All clients", "Requirements", "Add client"]],
    "Ad tests",
    ["Reports", ["Overview", "By client"]],
  ],
  "Client Partners read every screen of their clients and can add a client",
);

assert.deepEqual(
  sidebar("viewer"),
  [
    "Today",
    ["Clients", ["Pipeline", "All clients", "Requirements"]],
    "Ad tests",
    ["Reports", ["Overview", "By client"]],
  ],
  "Viewers are read-only: no Add client",
);

assert.deepEqual(
  visibleNavigation(() => false),
  [],
  "A user without capabilities (no profile yet) sees nothing",
);
assert.deepEqual(visibleNavigation(roleAccess(null)), [], "No role, no sidebar");

console.log("navigation configuration tests passed");
