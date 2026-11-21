import assert from "node:assert/strict";
import { emptyProgress, isInactiveStatus, stageNumber, type ClientRiskRow } from "./am.ts";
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

function row(patch: Partial<ClientRiskRow> = {}): ClientRiskRow {
  return {
    client_id: "client-1",
    name: "Client",
    business: "Business",
    status: "Active",
    status_id: null,
    assigned_am_id: null,
    client_partner: null,
    offer: "OSS",
    niche: "Finance",
    phase: "Build",
    stage_number: 2,
    assets_done: 0,
    assets_total: 9,
    assets_sent: 0,
    assets_not_approved: 0,
    next_step: "Write the VSL script",
    missing_from_client: null,
    onboarding_form: "Filled",
    last_update: "2026-11-20T10:00:00Z",
    days_since_update: 0,
    ad_tests_total: 0,
    ad_tests_live: 0,
    ad_tests_winners: 0,
    latest_spend: null,
    latest_leads: null,
    latest_booked_calls: null,
    latest_cpl: null,
    latest_cost_per_booked_call: null,
    latest_period: null,
    latest_period_end: null,
    is_inactive: false,
    risk_score: 0,
    ...patch,
  };
}

// Stage numbering: 7 delivery stages, Paused is outside the sequence.
assert.equal(stageNumber("Onboarding"), 1);
assert.equal(stageNumber("Scale"), 7);
assert.equal(stageNumber("Paused"), null);
assert.equal(operationalStage({ phase: "Approval", stage_number: 3 }), "3/7 Approval");
assert.equal(operationalStage({ phase: "Paused", stage_number: null }), "Paused");
assert.equal(emptyProgress({ id: "c", phase: "Go live" }).stage_number, 5);

// Inactive statuses never generate work.
assert.equal(isInactiveStatus("Paused"), true);
assert.equal(isInactiveStatus("Churn"), true);
assert.equal(isInactiveStatus("Onboarding"), false);
const churned = row({ status: "Churn", next_step: null, assets_not_approved: 3 });
assert.deepEqual(needsActionReasons(churned), []);
assert.equal(nextActionFor(churned), null);
assert.equal(pipelineStageFor(churned), null);

// A healthy client only shows its next step.
const healthy = row();
assert.equal(needsOperationalAction(healthy), false);
assert.deepEqual(
  needsActionReasons(healthy).map((reason) => reason.key),
  ["pending"],
);
assert.equal(pipelineStageFor(healthy), "Build");

// Missing next step, waiting on client, rejected asset, stale and no report.
assert.equal(isMissingNextAction(row({ next_step: "  " })), true);
assert.equal(isStaleAccount(row({ days_since_update: 14 })), true);
assert.equal(isStaleAccount(row({ days_since_update: 13 })), false);
assert.equal(isMissingReport(row({ phase: "Optimize", stage_number: 6 })), true);
assert.equal(
  isMissingReport(row({ phase: "Optimize", stage_number: 6, latest_period: "2026-11-01" })),
  false,
);
const troubled = row({
  assets_not_approved: 2,
  missing_from_client: "Logo and photos",
  next_step: null,
  days_since_update: 20,
});
assert.deepEqual(
  needsActionReasons(troubled).map((reason) => reason.key),
  ["not-approved", "missing-info", "missing-action", "stale"],
);
assert.equal(riskSignals(troubled)[0]?.label, "2 assets not approved");

// Queue order: rejected assets first, then waiting on client, then the rest.
const ordered = [
  row({ client_id: "stale", days_since_update: 30 }),
  row({ client_id: "waiting", missing_from_client: "Ad account access" }),
  row({ client_id: "rejected", assets_not_approved: 1 }),
].sort(compareOperationalRows);
assert.deepEqual(
  ordered.map((item) => item.client_id),
  ["rejected", "waiting", "stale"],
);

console.log("account operation checks passed");
