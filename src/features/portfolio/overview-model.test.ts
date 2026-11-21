import assert from "node:assert/strict";
import {
  attentionReasons,
  isAdsLive,
  needsAttention,
  pipelineColumnFor,
  stageDistribution,
} from "./overview-model.ts";

type Row = Parameters<typeof attentionReasons>[0];

function row(overrides: Partial<Row> = {}): Row {
  return {
    client_id: "c1",
    status: "Active",
    phase: "Build",
    stage_number: 2,
    assets_not_approved: 0,
    missing_from_client: null,
    next_step: "Write VSL script",
    days_since_update: 0,
    ...overrides,
  };
}

assert.deepEqual(attentionReasons(row()), [], "A healthy client needs nothing");
assert.deepEqual(
  attentionReasons(row({ missing_from_client: "Logo" })).map((r) => r.key),
  ["waiting-client"],
);
assert.deepEqual(
  attentionReasons(row({ next_step: "Waiting on CP for ad account ID" })).map((r) => r.key),
  ["waiting-next-step"],
);
assert.deepEqual(
  attentionReasons(row({ assets_not_approved: 2, days_since_update: 7 })).map((r) => r.key),
  ["not-approved", "stalled"],
);
assert.equal(attentionReasons(row({ days_since_update: 6 })).length, 0, "Stalled starts at 7 days");
assert.equal(
  attentionReasons(row({ phase: "Paused", stage_number: null, missing_from_client: "Logo" }))
    .length,
  0,
  "Paused clients never need attention",
);
assert.equal(attentionReasons(row({ status: "Churn", days_since_update: 30 })).length, 0);

const ordered = needsAttention([
  row({ client_id: "a", days_since_update: 8 }),
  row({ client_id: "b", missing_from_client: "Photos", assets_not_approved: 1 }),
  row({ client_id: "c" }),
]);
assert.deepEqual(
  ordered.map((entry) => entry.row.client_id),
  ["b", "a"],
  "Most reasons first; healthy clients are left out",
);

assert.equal(pipelineColumnFor(row({ status: "Paused" })), "Paused");
assert.equal(pipelineColumnFor(row({ phase: "Approval" })), "Approval");
assert.equal(isAdsLive(row({ phase: "Go live", stage_number: 5 })), true);
assert.equal(isAdsLive(row({ phase: "Editing", stage_number: 4 })), false);
assert.equal(isAdsLive(row({ phase: "Scale", stage_number: 7, status: "Paused" })), false);

const distribution = stageDistribution([
  row({ phase: "Onboarding", stage_number: 1 }),
  row({ phase: "Onboarding", stage_number: 1 }),
  row({ phase: "Scale", stage_number: 7 }),
  row({ phase: "Build", status: "Paused" }),
  row({ phase: "Build", status: "Churn" }),
]);
assert.equal(distribution.length, 8, "7 stages + Paused");
assert.equal(distribution.find((d) => d.phase === "Onboarding")?.count, 2);
assert.equal(distribution.find((d) => d.phase === "Paused")?.count, 1);
assert.equal(
  distribution.reduce((sum, d) => sum + d.count, 0),
  4,
  "Churned clients are out of the pipeline",
);

console.log("overview model tests passed");
