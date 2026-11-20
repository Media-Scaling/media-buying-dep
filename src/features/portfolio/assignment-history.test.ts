import { strict as assert } from "node:assert";
import { toAssignmentHistoryEvent, toClientActivityEvent } from "./assignment-history";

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
  createdAt: "2026-09-17T12:15:00.000Z",
});

console.log("assignment history normalization checks passed");
