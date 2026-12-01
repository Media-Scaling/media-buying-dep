import assert from "node:assert/strict";
import {
  getActiveNavigation,
  navigationLabel,
  NAVIGATION_GROUPS,
} from "./app-navigation-config.ts";

const items = NAVIGATION_GROUPS.flatMap((group) => group.items);
const labels = items.map((item) => item.label);

assert.ok(
  items.every((item) => Boolean(item.to)),
  "Primary navigation must contain live routes only",
);
assert.equal(
  new Set(items.map((item) => item.icon)).size,
  items.length,
  "Every navigation item has its own icon",
);
assert.equal(new Set(items.map((item) => item.to)).size, items.length, "No route is listed twice");

assert.deepEqual(
  NAVIGATION_GROUPS.find((group) => group.id === "workspace")?.items.map((item) => item.label),
  ["Overview", "Pipeline", "Action queue", "Clients", "Assets"],
  "The priority screens lead the navigation",
);
assert.ok(!labels.some((label) => /roadmap|soon/i.test(label)), "No roadmap placeholders");
assert.ok(!labels.some((label) => /\bAM\b|account manager/i.test(label)), "No AM wording");

assert.equal(getActiveNavigation("/dashboard")?.item.label, "Overview");
assert.equal(getActiveNavigation("/pipeline")?.group.id, "workspace");
assert.equal(getActiveNavigation("/clients/123")?.item.label, "Clients");
assert.equal(getActiveNavigation("/clients/new")?.item.label, "Clients");
assert.equal(getActiveNavigation("/clients/import")?.item.label, "Import");
assert.equal(getActiveNavigation("/clients/import")?.group.id, "settings");
assert.equal(getActiveNavigation("/setup")?.item.label, "Assets");
assert.equal(getActiveNavigation("/test-slots")?.group.id, "media-buying");
assert.equal(getActiveNavigation("/reports")?.group.id, "media-buying");
assert.equal(getActiveNavigation("/team")?.item.label, "Team & access");
assert.equal(getActiveNavigation("/client-statuses")?.item.label, "Client statuses");
assert.equal(getActiveNavigation("/client-lists")?.item.label, "Client lists");
assert.equal(getActiveNavigation("/client-lists")?.group.id, "settings");
assert.equal(
  NAVIGATION_GROUPS.flatMap((group) => group.items).find((item) => item.to === "/client-lists")
    ?.capability,
  "process.manage",
  "Only admins and managers manage the client lists (CP, niche, close model, CRM)",
);
assert.equal(getActiveNavigation("/operation")?.item.label, "Action queue");
assert.equal(getActiveNavigation("/team-performance")?.group.id, "media-buying");
assert.equal(
  items.find((item) => item.to === "/operation")?.capability,
  "operations.view",
  "The action queue shows only to roles that can open it",
);
assert.equal(
  items.find((item) => item.to === "/team-performance")?.capability,
  "reports.team",
  "Team performance shows only to roles that can open it",
);
assert.equal(getActiveNavigation("/not-a-route"), null);

assert.equal(
  NAVIGATION_GROUPS.find((group) => group.id === "workspace")?.capability,
  undefined,
  "Every signed-in role can open the workspace",
);
assert.equal(
  NAVIGATION_GROUPS.find((group) => group.id === "settings")?.capability,
  "team.manage",
  "Team and configuration tools must remain manager-only",
);

assert.equal(navigationLabel(getActiveNavigation("/clients")!.item, false), "My clients");
assert.equal(navigationLabel(getActiveNavigation("/clients")!.item, true), "Clients");
assert.equal(navigationLabel(getActiveNavigation("/setup")!.item, false), "Assets");

console.log("navigation configuration tests passed");
