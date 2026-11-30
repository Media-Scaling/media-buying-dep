import assert from "node:assert/strict";
import {
  clientFromOverview,
  toClientOverviewRow,
  type ClientOverviewRow,
} from "./client-overview.ts";
import { inPipeline, isAdsLive, pipelineColumnFor, stageDistribution } from "./overview-model.ts";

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
    days_since_update: 0,
    in_pipeline: true,
    pipeline_column: "Build",
    is_paused: false,
    ads_live: false,
    ...overrides,
  });
}

// Numeric columns arrive as strings for large numerics; they are normalized.
assert.equal(toClientOverviewRow({ mtd_cpl: "12.50", ticket: null }).mtd_cpl, 12.5);
assert.equal(toClientOverviewRow({ ticket: null }).ticket, null);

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
