import { strict as assert } from "node:assert";
import { managementKeys } from "./management/query-keys.ts";
import { mediaBuyingKeys } from "./media-buying/query-keys.ts";
import { notificationKeys } from "./notifications/query-keys.ts";
import { operationsKeys } from "./operations/query-keys.ts";
import { portfolioKeys } from "./portfolio/query-keys.ts";

const roots = [
  managementKeys.all[0],
  mediaBuyingKeys.all[0],
  notificationKeys.all[0],
  operationsKeys.all[0],
  portfolioKeys.all[0],
];

assert.equal(new Set(roots).size, roots.length, "Every domain must own a distinct cache root");
assert.deepEqual(portfolioKeys.client("client-1"), ["portfolio", "client", "client-1"]);
assert.deepEqual(portfolioKeys.assignmentHistory("client-1"), [
  "portfolio",
  "assignment-history",
  "client-1",
]);
assert.deepEqual(notificationKeys.list(true), ["notifications", "list", { unreadOnly: true }]);
assert.deepEqual(operationsKeys.testSlots("client-1"), ["operations", "test-slots", "client-1"]);
assert.deepEqual(operationsKeys.testSlotSummary(), ["operations", "test-slot-summary"]);
assert.deepEqual(mediaBuyingKeys.reports("client-1"), ["media-buying", "reports", "client-1"]);

console.log("domain query-key checks passed");
