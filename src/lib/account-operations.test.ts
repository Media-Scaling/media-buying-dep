import assert from "node:assert/strict";
import {
  countedChecklistItems,
  nextChecklistItem,
  type TemplateItem,
  type ChecklistItem,
} from "./am.ts";
import {
  compareOperationalRows,
  effectiveNextAction,
  isActionOverdue,
  isMissingNextAction,
  isOverdueAccount,
  isRowActionDueToday,
  isStaleAccount,
  needsActionReasons,
  needsOperationalAction,
  operationStageFor,
  pipelineStageFor,
  operationalStage,
  overdueReasons,
} from "../features/operations/model/account-operation.ts";
import { rebaseDraftFields, sameDraftFields } from "../features/process/draft-fields.ts";

assert.equal(
  operationalStage({ status: "Onboarding", stageKey: "page_building", done: 8, total: 38 }),
  "Page building",
);
assert.equal(
  operationalStage({
    status: "Onboarding",
    stageKey: "campaign_setup",
    done: 26,
    total: 38,
  }),
  "Campaign setup",
);
assert.equal(
  operationalStage({
    status: "Onboarding",
    stageKey: "ready_to_launch",
    done: 30,
    total: 38,
  }),
  "Ready to launch",
);
assert.equal(
  operationalStage({ status: "Live", stageKey: "product_definition", done: 5, total: 38 }),
  "Product and test definition",
);
assert.equal(operationalStage({ status: "Live", stageKey: null, done: 38, total: 38 }), "Live");
assert.equal(
  operationalStage({ status: "Onboarding", stageKey: null, done: 5, total: 38 }),
  "Needs review",
);
assert.equal(isActionOverdue("2000-01-01", "Review the landing page"), true);
assert.equal(isActionOverdue("2000-01-01", ""), false);
assert.equal(
  effectiveNextAction({
    status: "Onboarding",
    manualAction: null,
    currentChecklistItem: "Build the landing page",
  }),
  "Build the landing page",
);
assert.equal(
  effectiveNextAction({
    status: "Onboarding",
    manualAction: "Wait for client approval",
    currentChecklistItem: "Build the landing page",
  }),
  "Wait for client approval",
);
assert.equal(
  effectiveNextAction({
    status: "Live",
    manualAction: null,
    currentChecklistItem: "Legacy pending task",
  }),
  "Legacy pending task",
);
assert.equal(
  effectiveNextAction({
    status: "Sleeping",
    manualAction: "Stale manual action",
    currentChecklistItem: "Legacy pending task",
  }),
  null,
);

const terminalRow = {
  status: "Sleeping",
  operational_stage: "Sleeping",
  current_operational_stage_key: null,
  checklist_done: 0,
  checklist_total: 0,
} as Parameters<typeof operationStageFor>[0];
assert.equal(operationStageFor(terminalRow), "Sleeping");
assert.equal(operationStageFor(terminalRow, "Offload"), "Offload");

const queueRow = (overrides: Record<string, unknown>) =>
  ({
    status: "Onboarding",
    next_action: null,
    current_checklist_item: "Install the Meta Pixel",
    action_due_date: null,
    blocker_notes: null,
    overdue_slots: 0,
    overdue_commitments: 0,
    stuck_in_qa: 0,
    operational_stage: "Technical QA",
    current_operational_stage_key: "technical_qa",
    checklist_done: 0,
    checklist_total: 10,
    priority: "Medium",
    days_since_movement: 0,
    ...overrides,
  }) as unknown as Parameters<typeof needsOperationalAction>[0];

// Inactive (Sleeping-behavior) accounts: old test slots no longer create work.
const inactive = queueRow({ status: "Sleeping", overdue_slots: 1, stuck_in_qa: 1 });
assert.equal(isOverdueAccount(inactive), false);
assert.equal(needsOperationalAction(inactive), false);
// Inactive accounts are left out of every indicator, commitments included.
assert.equal(isOverdueAccount(queueRow({ status: "Sleeping", overdue_commitments: 1 })), false);
assert.equal(
  needsOperationalAction(queueRow({ status: "Sleeping", blocker_notes: "Waiting on refund" })),
  false,
);
// Live accounts keep slot deadlines.
assert.deepEqual(overdueReasons(queueRow({ status: "Live", overdue_slots: 2 })), [
  "2 test slots overdue",
]);
assert.deepEqual(overdueReasons(queueRow({ action_due_date: "2000-01-01", overdue_slots: 1 })), [
  "Next action overdue",
  "1 test slot overdue",
]);

// Ordinary checklist work belongs in the daily queue, even without an alert.
assert.equal(needsOperationalAction(queueRow({})), true);
// Live does not hide launch-verification work, but a completed Live account is terminal.
assert.equal(
  isMissingNextAction(
    queueRow({ status: "Live", current_checklist_item: null, checklist_done: 9 }),
  ),
  true,
);
assert.equal(
  isMissingNextAction(
    queueRow({ status: "Live", current_checklist_item: null, checklist_done: 10 }),
  ),
  false,
);
assert.equal(isStaleAccount(queueRow({ days_since_movement: 14 })), true);
assert.equal(isStaleAccount(queueRow({ status: "Sleeping", days_since_movement: 30 })), false);

// Waiting on the client: the pending step alone is not ours yet.
assert.equal(needsOperationalAction(queueRow({ waiting_on: "Client" })), false);
assert.equal(needsOperationalAction(queueRow({ waiting_on: "External" })), false);
assert.equal(needsOperationalAction(queueRow({ waiting_on: "Tech" })), true);
// ...but a reached follow-up date, a blocker or 14+ days stalled bring it back.
assert.equal(
  needsOperationalAction(queueRow({ waiting_on: "Client", action_due_date: "2000-01-01" })),
  true,
);
assert.equal(
  needsOperationalAction(queueRow({ waiting_on: "Client", blocker_notes: "No access" })),
  true,
);
assert.equal(
  needsOperationalAction(queueRow({ waiting_on: "Client", days_since_movement: 20 })),
  true,
);
assert.deepEqual(
  needsActionReasons(queueRow({})).map((reason) => reason.key),
  ["pending"],
);
assert.deepEqual(
  needsActionReasons(queueRow({ stuck_in_qa: 1, days_since_movement: 15 })).map(
    (reason) => reason.label,
  ),
  ["1 stuck in QA", "15d without movement"],
);
// Every active account sits in exactly one pipeline stage.
assert.equal(pipelineStageFor(queueRow({})), "tech");
assert.equal(pipelineStageFor(queueRow({ operational_stage: "Pending access" })), "pending-access");
assert.equal(pipelineStageFor(queueRow({ operational_stage: "Campaign setup" })), "ads");
assert.equal(pipelineStageFor(queueRow({ status: "Sleeping" })), null);

const now = new Date();
const localToday = [
  now.getFullYear(),
  String(now.getMonth() + 1).padStart(2, "0"),
  String(now.getDate()).padStart(2, "0"),
].join("-");
assert.equal(isRowActionDueToday(queueRow({ action_due_date: localToday })), true);
assert.equal(
  compareOperationalRows(queueRow({}), queueRow({ blocker_notes: "Client approval" })) > 0,
  true,
);

const task = (id: string, phase: number, order: number): TemplateItem => ({
  id,
  phase_id: `phase-${phase}`,
  phase_number: phase,
  phase_name: `Phase ${phase}`,
  template_version_id: "version",
  item_key: id,
  item_order: order,
  item_text: id,
  operational_stage_key: "page_building",
  is_active: true,
  is_required: true,
});
const completed = (id: string): ChecklistItem => ({
  id: `client-${id}`,
  client_id: "client",
  template_item_id: id,
  template_version_id: "version",
  item_key: id,
  retired_at: null,
  status: "Feito",
  notes: null,
});
// Phase order wins over the global item number, even for newly added tasks.
const template = [task("later-phase", 2, 1), task("new-early-task", 1, 46), task("first", 1, 12)];
assert.equal(nextChecklistItem(template, [])?.id, "first");
assert.equal(nextChecklistItem(template, [completed("first")])?.id, "new-early-task");
assert.equal(
  nextChecklistItem(template, [completed("first"), completed("new-early-task")])?.id,
  "later-phase",
);
assert.equal(
  nextChecklistItem(
    template,
    template.map((item) => completed(item.id)),
  ),
  undefined,
);
assert.equal(nextChecklistItem([], []), undefined);
assert.equal(nextChecklistItem([{ ...task("inactive", 1, 1), is_active: false }], []), undefined);
assert.equal(template[0]?.id, "later-phase", "choosing a task must not reorder the query cache");
// A task removed for this client is skipped, even while still pending.
const removedForClient = (id: string): ChecklistItem => ({
  ...completed(id),
  status: "Pendente",
  excluded_at: "2026-10-08T12:00:00Z",
});
assert.equal(nextChecklistItem(template, [removedForClient("first")])?.id, "new-early-task");
assert.equal(
  countedChecklistItems([removedForClient("first"), completed("later-phase")]).length,
  1,
);

const saved = { text: "Build the page", stage: "page_building", active: true };
const edited = { ...saved, stage: "technical_qa" };
const dirty = { base: saved, values: edited };
assert.equal(
  sameDraftFields(dirty.values, saved),
  false,
  "stage-only edits must block publication",
);
assert.equal(
  rebaseDraftFields(dirty, { ...saved }),
  dirty,
  "an ordinary refresh must retain edits",
);
const remotelyChanged = { ...saved, text: "Build the revised page" };
assert.deepEqual(
  rebaseDraftFields(dirty, remotelyChanged).values,
  edited,
  "refreshing changed metadata must retain local edits",
);
const acknowledged = rebaseDraftFields(dirty, edited);
assert.equal(
  sameDraftFields(acknowledged.values, acknowledged.base),
  true,
  "successful save clears dirty state",
);
assert.deepEqual(
  rebaseDraftFields({ base: saved, values: saved }, remotelyChanged).values,
  remotelyChanged,
);
assert.equal(
  sameDraftFields({ ...saved, active: false }, saved),
  false,
  "activation edits must block publication",
);

console.log("account operations tests passed");
