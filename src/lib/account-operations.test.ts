import assert from "node:assert/strict";
import {
  toClientOverviewRow,
  type ClientOverviewRow,
} from "../features/portfolio/client-overview.ts";
import {
  compareOperationalRows,
  isMissingNextAction,
  isMissingReport,
  isStaleAccount,
  needsActionReasons,
  needsOperationalAction,
  nextActionFor,
  operationalStage,
  pipelineStageFor,
  riskSignals,
} from "../features/operations/model/account-operation.ts";

// The action queue reads client_overview's flags; the rules themselves are
// checked against the database in supabase/tests/client_overview_rules.sql.

function row(patch: Partial<ClientOverviewRow> = {}): ClientOverviewRow {
  return toClientOverviewRow({
    client_id: "client-1",
    name: "Client",
    business: "Business",
    status_behavior: "Active",
    phase: "Build",
    pipeline_column: "Build",
    stage_number: 2,
    assets_done: 0,
    assets_total: 9,
    assets_not_approved: 0,
    next_step: "Write the VSL script",
    missing_from_client: null,
    days_since_update: 0,
    is_inactive: false,
    is_stalled: false,
    attention_reasons: [],
    needs_attention: false,
    risk_score: 0,
    ...patch,
  });
}

assert.equal(operationalStage({ phase: "Approval", stage_number: 3 }), "3/7 Approval");
assert.equal(operationalStage({ phase: "Paused", stage_number: null }), "Paused");

// Inactive accounts never generate work.
const churned = row({ is_inactive: true, pipeline_column: null, next_step: "Call" });
assert.deepEqual(needsActionReasons(churned), []);
assert.equal(nextActionFor(churned), null);
assert.equal(pipelineStageFor(churned), null);
assert.equal(pipelineStageFor(row({ pipeline_column: "Paused", is_inactive: true })), null);

// A healthy client only shows its next step.
const healthy = row();
assert.equal(needsOperationalAction(healthy), false);
assert.deepEqual(
  needsActionReasons(healthy).map((reason) => reason.key),
  ["pending"],
);
assert.equal(pipelineStageFor(healthy), "Build");

// Queue filters read the view's reasons and flags.
assert.equal(isMissingNextAction(row({ attention_reasons: ["no_next_step"] })), true);
assert.equal(isMissingNextAction(row({ next_step: null })), false, "the view decides");
assert.equal(isStaleAccount(row({ is_stalled: true })), true);
assert.equal(isStaleAccount(row({ days_since_update: 30 })), false, "the view decides");
assert.equal(isMissingReport(row({ attention_reasons: ["no_report"] })), true);

const troubled = row({
  assets_not_approved: 2,
  missing_from_client: "Logo and photos",
  next_step: null,
  days_since_update: 20,
  attention_reasons: ["not_approved", "waiting_on_client", "no_next_step", "stalled"],
  needs_attention: true,
});
assert.equal(needsOperationalAction(troubled), true);
assert.deepEqual(
  needsActionReasons(troubled).map((reason) => reason.key),
  ["not_approved", "waiting_on_client", "no_next_step", "stalled"],
);
assert.equal(riskSignals(troubled)[0]?.label, "2 assets not approved");

// Queue order: the database risk score, then the longest without update.
const ordered = [
  row({ client_id: "stale", risk_score: 2, days_since_update: 30 }),
  row({ client_id: "waiting", risk_score: 2, days_since_update: 3 }),
  row({ client_id: "rejected", risk_score: 4 }),
].sort(compareOperationalRows);
assert.deepEqual(
  ordered.map((item) => item.client_id),
  ["rejected", "stale", "waiting"],
);

console.log("account operation checks passed");
