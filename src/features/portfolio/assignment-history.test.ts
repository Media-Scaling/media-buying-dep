import { strict as assert } from "node:assert";
import {
  adTestRunEventTitle,
  changeEventTitle,
  toAssignmentHistoryEvent,
  toClientActivityEvent,
  type AdTestRunEvent,
  type ChangeEvent,
} from "./assignment-history";

const reassigned = toAssignmentHistoryEvent({
  id: "event-1",
  event_type: "client.reassigned",
  actor_id: "manager-1",
  payload: {
    previous_assigned_am_id: "am-1",
    assigned_am_id: "am-2",
    reason: "Portfolio balancing",
  },
  created_at: "2026-09-17T12:00:00.000Z",
});

assert.deepEqual(reassigned, {
  id: "event-1",
  eventType: "client.reassigned",
  actorId: "manager-1",
  previousAmId: "am-1",
  assignedAmId: "am-2",
  reason: "Portfolio balancing",
  createdAt: "2026-09-17T12:00:00.000Z",
});

const baseline = toAssignmentHistoryEvent({
  id: "event-2",
  event_type: "client.assignment_baseline",
  actor_id: null,
  payload: { previous_assigned_am_id: null, assigned_am_id: "am-2", baseline: true },
  created_at: "2026-09-17T12:05:00.000Z",
});

assert.equal(baseline?.actorId, null);
assert.equal(baseline?.previousAmId, null);
assert.equal(baseline?.assignedAmId, "am-2");
assert.equal(baseline?.reason, null);

assert.equal(
  toAssignmentHistoryEvent({
    id: "event-3",
    event_type: "client.updated",
    actor_id: "manager-1",
    payload: {},
    created_at: "2026-09-17T12:10:00.000Z",
  }),
  null,
);

const automaticStatus = toClientActivityEvent({
  id: "event-4",
  event_type: "client.status_automatically_changed",
  actor_id: null,
  payload: {
    previous_status_name: "Start",
    status_name: "Onboarding",
    reason: "first_checklist_task_completed",
  },
  created_at: "2026-09-17T12:15:00.000Z",
});

assert.deepEqual(automaticStatus, {
  id: "event-4",
  eventType: "client.status_automatically_changed",
  actorId: null,
  previousStatusName: "Start",
  statusName: "Onboarding",
  reason: "first_checklist_task_completed",
  viaClaude: false,
  createdAt: "2026-09-17T12:15:00.000Z",
});

// Field and asset changes logged by the database (who, what, old -> new).
const assetChange = toClientActivityEvent({
  id: "event-5",
  event_type: "asset.updated",
  actor_id: "admin-1",
  payload: { asset: "vsl_recorded", changes: { status: { from: "Not started", to: "Approved" } } },
  created_at: "2026-11-21T12:00:00.000Z",
});
assert.deepEqual(assetChange, {
  id: "event-5",
  eventType: "asset.updated",
  actorId: "admin-1",
  asset: "VSL recorded",
  stage: null,
  automatic: null,
  changes: [{ field: "status", label: "Status", from: "Not started", to: "Approved" }],
  viaClaude: false,
  createdAt: "2026-11-21T12:00:00.000Z",
});

const statusChange = toClientActivityEvent({
  id: "event-6",
  event_type: "client.updated",
  actor_id: "admin-1",
  payload: {
    changes: {
      status_id: { from: "s1", to: "s2", from_label: "Onboarding", to_label: "Active" },
      next_step: { from: null, to: "Send VSL script" },
    },
  },
  created_at: "2026-11-21T12:05:00.000Z",
});
assert.ok(statusChange && "changes" in statusChange);
assert.deepEqual(statusChange.changes, [
  { field: "status_id", label: "Status", from: "Onboarding", to: "Active" },
  { field: "next_step", label: "Next step", from: "empty", to: "Send VSL script" },
]);

const lookupChange = toClientActivityEvent({
  id: "event-8",
  event_type: "client.updated",
  actor_id: "admin-1",
  payload: {
    changes: {
      client_partner_id: { from: "cp-1", to: "cp-2", from_label: "Andy", to_label: "Maria" },
      niche_id: { from: null, to: "n-1", from_label: null, to_label: "Home services" },
      close_model_id: { from: null, to: "cm-1", from_label: null, to_label: "Webinar" },
      crm_id: { from: "crm-1", to: null, from_label: "HubSpot", to_label: null },
    },
  },
  created_at: "2026-11-23T12:00:00.000Z",
});
assert.ok(lookupChange && "changes" in lookupChange);
assert.deepEqual(lookupChange.changes, [
  { field: "client_partner_id", label: "Client Partner", from: "Andy", to: "Maria" },
  { field: "niche_id", label: "Niche", from: "empty", to: "Home services" },
  { field: "close_model_id", label: "Close model", from: "empty", to: "Webinar" },
  { field: "crm_id", label: "CRM", from: "HubSpot", to: "empty" },
]);

// Launch dates (0024): the payload carries US labels; they are shown as is.
const launchChange = toClientActivityEvent({
  id: "event-9",
  event_type: "client.updated",
  actor_id: "mb-1",
  payload: {
    changes: {
      expected_launch_date: {
        from: null,
        to: "2026-12-04",
        from_label: null,
        to_label: "12/04/2026",
      },
      launched_on: { from: "2026-12-02", to: null, from_label: "12/02/2026", to_label: null },
    },
  },
  created_at: "2026-12-07T12:00:00.000Z",
});
assert.ok(launchChange && "changes" in launchChange);
assert.deepEqual(launchChange.changes, [
  {
    field: "expected_launch_date",
    label: "Expected ads launch",
    from: "empty",
    to: "12/04/2026",
  },
  { field: "launched_on", label: "Ads live since", from: "12/02/2026", to: "empty" },
]);

const legacyPhase = toClientActivityEvent({
  id: "event-7",
  event_type: "client.phase_changed",
  actor_id: null,
  payload: { previous_phase: "Build", phase: "Approval" },
  created_at: "2026-11-21T12:10:00.000Z",
});
assert.ok(legacyPhase && "changes" in legacyPhase);
assert.deepEqual(legacyPhase.changes, [
  { field: "phase", label: "Stage", from: "Build", to: "Approval" },
]);

// Requirement changes (0014): name and stage come from the payload.
const requirementChange = toClientActivityEvent({
  id: "event-9",
  event_type: "requirement.updated",
  actor_id: "admin-1",
  payload: {
    requirement_id: "r-1",
    requirement: "Emails",
    stage: "Build",
    legacy_asset: "emails",
    changes: { status: { from: "Sent", to: "Approved" } },
  },
  created_at: "2026-11-30T12:00:00.000Z",
});
assert.deepEqual(requirementChange, {
  id: "event-9",
  eventType: "requirement.updated",
  actorId: "admin-1",
  asset: "Emails",
  stage: "Build",
  automatic: null,
  changes: [{ field: "status", label: "Status", from: "Sent", to: "Approved" }],
  viaClaude: false,
  createdAt: "2026-11-30T12:00:00.000Z",
});
assert.equal(changeEventTitle(requirementChange as ChangeEvent), "Emails (Build) marked Approved");

const requirementLink = toClientActivityEvent({
  id: "event-10",
  event_type: "requirement.updated",
  actor_id: "admin-1",
  payload: {
    requirement: "Pages",
    stage: "Build",
    legacy_asset: null,
    changes: {
      link: { from: null, to: "https://example.com" },
      notes: { from: null, to: "Waiting on copy" },
    },
  },
  created_at: "2026-11-30T12:01:00.000Z",
});
assert.equal(changeEventTitle(requirementLink as ChangeEvent), "Pages (Build) updated");
assert.deepEqual(
  (requirementLink as ChangeEvent).changes.map((change) => change.label),
  ["Link", "Notes"],
);

// Automatic stage move: client.updated with automatic + trigger.
const automaticMove = toClientActivityEvent({
  id: "event-11",
  event_type: "client.updated",
  actor_id: "admin-1",
  payload: {
    changes: { phase: { from: "Build", to: "Approval" } },
    automatic: true,
    trigger: { requirement_id: "r-1", requirement: "Emails", stage: "Build" },
  },
  created_at: "2026-11-30T12:00:00.000Z",
});
assert.ok(automaticMove && "automatic" in automaticMove);
assert.deepEqual(automaticMove.automatic, { requirement: "Emails", stage: "Build" });
assert.equal(
  changeEventTitle(automaticMove),
  "Stage moved to Approval automatically after Emails was approved",
);

// A manual stage change is not automatic.
const manualMove = toClientActivityEvent({
  id: "event-12",
  event_type: "client.updated",
  actor_id: "admin-1",
  payload: { changes: { phase: { from: "Build", to: "Approval" } } },
  created_at: "2026-11-30T12:05:00.000Z",
});
assert.ok(manualMove && "automatic" in manualMove);
assert.equal(manualMove.automatic, null);
assert.equal(changeEventTitle(manualMove), "Stage changed");
assert.equal(changeEventTitle(assetChange as ChangeEvent), "VSL recorded updated");

// Ad test runs (0017): labelled with the test angle.
const runStarted = toClientActivityEvent({
  id: "event-13",
  event_type: "ad_test_run.started",
  actor_id: "am-1",
  payload: { test_id: "t-1", angle: "Fear of missing out", client_name: "Acme", status: "Briefed" },
  created_at: "2026-12-01T12:00:00.000Z",
});
assert.deepEqual(runStarted, {
  id: "event-13",
  eventType: "ad_test_run.started",
  actorId: "am-1",
  angle: "Fear of missing out",
  status: "Briefed",
  changes: [],
  createdAt: "2026-12-01T12:00:00.000Z",
  viaClaude: false,
});
assert.equal(
  adTestRunEventTitle(runStarted as AdTestRunEvent),
  'Ad test "Fear of missing out" started (Briefed)',
);

const runMoved = toClientActivityEvent({
  id: "event-14",
  event_type: "ad_test_run.updated",
  actor_id: "am-1",
  payload: {
    test_id: "t-1",
    angle: "Fear of missing out",
    client_name: "Acme",
    changes: { status: { from: "Live", to: "Winner" } },
  },
  created_at: "2026-12-01T12:05:00.000Z",
}) as AdTestRunEvent;
assert.equal(adTestRunEventTitle(runMoved), 'Ad test "Fear of missing out" moved to Winner');
assert.deepEqual(runMoved.changes, [
  { field: "status", label: "Status", from: "Live", to: "Winner" },
]);

const runDeleted = toClientActivityEvent({
  id: "event-15",
  event_type: "ad_test_run.deleted",
  actor_id: "manager-1",
  payload: { test_id: "t-1", angle: null, client_name: "Acme", status: "Live" },
  created_at: "2026-12-01T12:10:00.000Z",
}) as AdTestRunEvent;
assert.equal(adTestRunEventTitle(runDeleted), 'Ad test "Untitled" run deleted');

// Changes made through the Claude connector are tagged in the payload (migration 0023).
const viaClaude = toClientActivityEvent({
  id: "event-16",
  event_type: "client.updated",
  actor_id: "cp-1",
  payload: { source: "claude_connector", changes: { offer: { from: "A", to: "B" } } },
  created_at: "2026-12-07T12:00:00.000Z",
});
assert.equal(viaClaude?.viaClaude, true);
assert.equal(assetChange?.viaClaude, false);

console.log("assignment history normalization checks passed");
