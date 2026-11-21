import assert from "node:assert/strict";
import {
  ATTENTION_REASON_KEYS,
  attentionReasonLabel,
  clientFromOverview,
  toClientOverviewRow,
  type ClientOverviewRow,
} from "./client-overview.ts";
import {
  attentionReasons,
  inPipeline,
  isAdsLive,
  needsAttention,
  pipelineColumnFor,
  stageDistribution,
} from "./overview-model.ts";

// The rules are computed by public.client_overview (checked against the live
// database by supabase/tests/client_overview_rules.sql). These tests pin how
// the app reads them: it must render the view's flags, never recompute them.

function row(overrides: Partial<ClientOverviewRow> = {}): ClientOverviewRow {
  return toClientOverviewRow({
    client_id: "c1",
    name: "Client",
    business: null,
    client_partner: "Andy",
    status_behavior: "Active",
    phase: "Build",
    stage_number: 2,
    assets_not_approved: 0,
    missing_from_client: null,
    next_step: "Write VSL script",
    days_since_update: 0,
    attention_reasons: [],
    in_pipeline: true,
    pipeline_column: "Build",
    is_paused: false,
    ads_live: false,
    ...overrides,
  });
}

assert.deepEqual(attentionReasons(row()), [], "No reason from the view, nothing shown");

// Reasons come from the view, in the view's order, with labels.
const flagged = row({
  attention_reasons: ["not_approved", "waiting_on_client", "stalled"],
  assets_not_approved: 2,
  missing_from_client: "Logo",
  days_since_update: 9,
});
assert.deepEqual(
  attentionReasons(flagged).map((reason) => reason.label),
  ["2 assets not approved", "Waiting on client: Logo", "No update in 9 days"],
);
assert.equal(attentionReasons(flagged)[0]?.tone, "critical");

// The app never adds a reason the view did not send (stalled is the view's call).
assert.equal(attentionReasons(row({ days_since_update: 30 })).length, 0);

// Every key the view can send has a label; unknown keys are dropped.
for (const key of ATTENTION_REASON_KEYS) {
  assert.ok(attentionReasonLabel(key, flagged).length > 0, `label for ${key}`);
}
assert.deepEqual(
  toClientOverviewRow({ attention_reasons: ["stalled", "made_up"] }).attention_reasons,
  ["stalled"],
);

// Numeric columns arrive as strings for large numerics; they are normalized.
assert.equal(toClientOverviewRow({ mtd_cpl: "12.50", ticket: null }).mtd_cpl, 12.5);
assert.equal(toClientOverviewRow({ ticket: null }).ticket, null);

const ordered = needsAttention([
  row({ client_id: "a", attention_reasons: ["stalled"], days_since_update: 8 }),
  row({
    client_id: "b",
    attention_reasons: ["not_approved", "waiting_on_client"],
    assets_not_approved: 1,
  }),
  row({ client_id: "c" }),
]);
assert.deepEqual(
  ordered.map((entry) => entry.row.client_id),
  ["b", "a"],
  "Most reasons first; healthy clients are left out",
);

assert.equal(pipelineColumnFor(row({ pipeline_column: "Paused" })), "Paused");
assert.equal(isAdsLive(row({ ads_live: true })), true);
assert.equal(isAdsLive(row({ ads_live: false, stage_number: 7 })), false, "Flag wins over stage");

const distribution = stageDistribution([
  row({ pipeline_column: "Onboarding" }),
  row({ pipeline_column: "Onboarding" }),
  row({ pipeline_column: "Scale" }),
  row({ pipeline_column: "Paused" }),
  row({ pipeline_column: null, in_pipeline: false }),
]);
assert.equal(distribution.length, 8, "7 stages + Paused");
assert.equal(distribution.find((d) => d.phase === "Onboarding")?.count, 2);
assert.equal(distribution.find((d) => d.phase === "Paused")?.count, 1);
assert.equal(
  distribution.reduce((sum, d) => sum + d.count, 0),
  4,
  "Churned clients are out of the pipeline",
);
assert.equal(inPipeline([row(), row({ in_pipeline: false })]).length, 1);

// The editable record is the clients columns of the overview row.
const record = clientFromOverview(row({ client_id: "c9", status_id: "s1" }));
assert.equal(record.id, "c9");
assert.equal(record.status_id, "s1");
assert.ok(!("status" in record), "the derived status is not part of the editable record");

console.log("overview model tests passed");
