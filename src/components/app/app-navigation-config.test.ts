import assert from "node:assert/strict";
import {
  getActiveNavigation,
  navigationLabel,
  NAVIGATION_GROUPS,
  REFERENCE_NAVIGATION_ITEM,
  UPCOMING_NAVIGATION_ITEMS,
} from "./app-navigation-config.ts";

const items = NAVIGATION_GROUPS.flatMap((group) => group.items);

assert.ok(UPCOMING_NAVIGATION_ITEMS.length > 0, "The roadmap should expose future modules");
assert.ok(
  UPCOMING_NAVIGATION_ITEMS.every((item) => !("to" in item) && item.comingSoon),
  "Upcoming items must not point to unfinished routes",
);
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

assert.equal(getActiveNavigation("/clients/123")?.item.label, "Clients");
assert.equal(getActiveNavigation("/operation")?.group.id, "workspace");
assert.equal(getActiveNavigation("/operation")?.item.label, "Action queue");
assert.equal(getActiveNavigation("/setup")?.group.id, "delivery");
assert.equal(getActiveNavigation("/reports")?.group.id, "performance");
assert.equal(getActiveNavigation("/pricing")?.group.id, "catalog");
assert.equal(getActiveNavigation("/currencies")?.group.id, "settings");
assert.equal(getActiveNavigation("/client-statuses")?.item.label, "Client statuses");
assert.equal(getActiveNavigation(REFERENCE_NAVIGATION_ITEM.to)?.item.label, "Quick reference");
assert.equal(getActiveNavigation("/not-a-route"), null);

assert.equal(
  NAVIGATION_GROUPS.find((group) => group.id === "workspace")?.capability,
  undefined,
  "AMs should be able to open their own operation queue",
);
assert.equal(
  NAVIGATION_GROUPS.find((group) => group.id === "settings")?.capability,
  "team.manage",
  "Team and configuration tools must remain manager-only",
);

const queue = getActiveNavigation("/operation")!.item;
assert.equal(navigationLabel(queue, false), "My queue", "AMs see their own queue");
assert.equal(navigationLabel(queue, true), "Action queue", "Managers see the team queue");
assert.equal(navigationLabel(getActiveNavigation("/clients")!.item, false), "My clients");
assert.equal(navigationLabel(getActiveNavigation("/setup")!.item, false), "Setup");

console.log("navigation configuration tests passed");
