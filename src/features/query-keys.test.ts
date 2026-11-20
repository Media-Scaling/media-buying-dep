import { strict as assert } from "node:assert";
import { catalogKeys } from "./catalog/query-keys.ts";
import { managementKeys } from "./management/query-keys.ts";
import { mediaBuyingKeys } from "./media-buying/query-keys.ts";
import { notificationKeys } from "./notifications/query-keys.ts";
import { operationsKeys } from "./operations/query-keys.ts";
import { portfolioKeys } from "./portfolio/query-keys.ts";
import { processKeys } from "./process/query-keys.ts";

const roots = [
  catalogKeys.all[0],
  managementKeys.all[0],
  mediaBuyingKeys.all[0],
  notificationKeys.all[0],
  operationsKeys.all[0],
  portfolioKeys.all[0],
  processKeys.all[0],
];

assert.equal(new Set(roots).size, roots.length, "Every domain must own a distinct cache root");
assert.deepEqual(portfolioKeys.client("client-1"), ["portfolio", "client", "client-1"]);
assert.deepEqual(portfolioKeys.assignmentHistory("client-1"), [
  "portfolio",
  "assignment-history",
  "client-1",
]);
assert.deepEqual(notificationKeys.list(true), ["notifications", "list", { unreadOnly: true }]);
assert.deepEqual(processKeys.commitments(), ["process", "commitments"]);
assert.deepEqual(processKeys.commitments("client-1"), ["process", "commitments", "client-1"]);
assert.deepEqual(operationsKeys.testSlots("client-1"), ["operations", "test-slots", "client-1"]);
assert.deepEqual(operationsKeys.testSlotSummary(), ["operations", "test-slot-summary"]);
assert.deepEqual(operationsKeys.reportingGeos(), ["operations", "reporting-geos"]);
assert.deepEqual(mediaBuyingKeys.reports("client-1"), ["media-buying", "reports", "client-1"]);
assert.deepEqual(catalogKeys.products(), ["catalog", "products"]);
assert.deepEqual(catalogKeys.productDeliverables("product-1"), [
  "catalog",
  "product-deliverables",
  "product-1",
]);
assert.deepEqual(catalogKeys.clientProducts("client-1"), [
  "catalog",
  "client-products",
  "client-1",
]);

console.log("domain query-key checks passed");
