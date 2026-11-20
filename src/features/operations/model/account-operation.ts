import {
  ROAS_TARGET,
  STALE_DAYS,
  fmtRoas,
  isInactiveStatus,
  operationalStageLabel,
  type ClientRiskRow,
  type ClientStatus,
  type OperationalStageKey,
} from "../../../lib/am.ts";

export function operationalStage({
  status,
  stageKey,
  done,
  total,
}: {
  status: ClientStatus;
  stageKey?: OperationalStageKey | null | undefined;
  done: number;
  total: number;
}) {
  if (status === "Sleeping") return "Sleeping";
  if (total > 0 && done >= total) return status === "Live" ? "Live" : "Ready to launch";
  if (stageKey) return operationalStageLabel[stageKey];
  if (status === "Live") return "Live";
  return operationalStageLabel[stageKey ?? "needs_review"];
}

/** Manual actions override the first pending checklist item for active accounts. */
export function effectiveNextAction({
  status,
  manualAction,
  currentChecklistItem,
}: {
  status: ClientStatus;
  manualAction?: string | null | undefined;
  currentChecklistItem?: string | null | undefined;
}) {
  if (status === "Sleeping") return null;
  const override = manualAction?.trim();
  if (override) return override;
  return currentChecklistItem?.trim() || null;
}

export function isActionOverdue(dueDate: string | null | undefined, nextAction?: string | null) {
  if (!dueDate || !nextAction?.trim()) return false;
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  return new Date(`${dueDate}T00:00:00`).getTime() < today.getTime();
}

export function isActionDueToday(dueDate: string | null | undefined, nextAction?: string | null) {
  if (!dueDate || !nextAction?.trim()) return false;
  const today = new Date();
  const localToday = [
    today.getFullYear(),
    String(today.getMonth() + 1).padStart(2, "0"),
    String(today.getDate()).padStart(2, "0"),
  ].join("-");
  return dueDate === localToday;
}

export function hasPendingChecklistWork(
  row: Pick<ClientRiskRow, "current_checklist_item" | "checklist_done" | "checklist_total">,
) {
  return (
    Boolean(row.current_checklist_item?.trim()) ||
    (row.checklist_total > 0 && row.checklist_done < row.checklist_total)
  );
}

export function operationStageFor(row: ClientRiskRow, terminalStatusName?: string | null) {
  if (
    terminalStatusName &&
    (row.status === "Sleeping" || (row.status === "Live" && !hasPendingChecklistWork(row)))
  ) {
    return terminalStatusName;
  }
  return (
    row.operational_stage ??
    operationalStage({
      status: row.status,
      stageKey: row.current_operational_stage_key,
      done: row.checklist_done,
      total: row.checklist_total,
    })
  );
}

export function nextActionFor(row: ClientRiskRow) {
  return effectiveNextAction({
    status: row.status,
    manualAction: row.next_action,
    currentChecklistItem: row.current_checklist_item,
  });
}

export function isRowActionOverdue(row: ClientRiskRow) {
  return isActionOverdue(row.action_due_date, nextActionFor(row));
}

export function isRowActionDueToday(row: ClientRiskRow) {
  return isActionDueToday(row.action_due_date, nextActionFor(row));
}

export function isMissingNextAction(row: ClientRiskRow) {
  if (isInactiveAccount(row)) return false;
  if (nextActionFor(row)) return false;
  return row.status !== "Live" || hasPendingChecklistWork(row);
}

/** Inactive accounts keep their history, but they never generate work or indicators. */
export function isInactiveAccount(row: Pick<ClientRiskRow, "status">) {
  return isInactiveStatus(row.status);
}

export function overdueSlotCount(row: ClientRiskRow) {
  return isInactiveAccount(row) ? 0 : row.overdue_slots;
}

export function stuckInQaCount(row: ClientRiskRow) {
  return isInactiveAccount(row) ? 0 : row.stuck_in_qa;
}

/** Every reason an account counts as overdue, in the order shown in the queue. */
export function overdueReasons(row: ClientRiskRow) {
  const reasons: string[] = [];
  if (isInactiveAccount(row)) return reasons;
  if (isRowActionOverdue(row)) reasons.push("Next action overdue");
  const slots = overdueSlotCount(row);
  if (slots > 0) reasons.push(`${slots} test slot${slots > 1 ? "s" : ""} overdue`);
  if (row.overdue_commitments > 0)
    reasons.push(
      `${row.overdue_commitments} commitment${row.overdue_commitments > 1 ? "s" : ""} overdue`,
    );
  return reasons;
}

export function isOverdueAccount(row: ClientRiskRow) {
  return overdueReasons(row).length > 0;
}

/** Parties outside the team: while we wait on them, the next step is not ours yet. */
const WAITING_ON_OTHERS = ["Client", "External"];

export function isWaitingOnOthers(row: Pick<ClientRiskRow, "waiting_on">) {
  return WAITING_ON_OTHERS.includes(row.waiting_on ?? "");
}

/** A pending next step that the team owns (not waiting on the client or a third party). */
export function hasPendingActionWithUs(row: ClientRiskRow) {
  return Boolean(nextActionFor(row)) && !isWaitingOnOthers(row);
}

/** Blocker notes or a test slot stuck in QA. */
export function isBlockedAccount(row: ClientRiskRow) {
  if (isInactiveAccount(row)) return false;
  return Boolean(row.blocker_notes?.trim()) || stuckInQaCount(row) > 0;
}

export type NeedsActionReason = {
  key: "overdue" | "due-today" | "blocked" | "missing-action" | "stale" | "pending";
  label: string;
  tone: "critical" | "warning" | "neutral";
};

/**
 * Every reason an active account is in "Needs action", most urgent first. An
 * account waiting on the client or a third party only enters through a date
 * (overdue or due today), a blocker, a missing next action or 14+ days stalled.
 */
export function needsActionReasons(row: ClientRiskRow): NeedsActionReason[] {
  if (isInactiveAccount(row)) return [];
  const reasons: NeedsActionReason[] = [];
  for (const label of overdueReasons(row))
    reasons.push({ key: "overdue", label, tone: "critical" });
  if (isRowActionDueToday(row))
    reasons.push({ key: "due-today", label: "Due today", tone: "warning" });
  if (row.blocker_notes?.trim())
    reasons.push({ key: "blocked", label: "Blocked", tone: "warning" });
  const stuckInQa = stuckInQaCount(row);
  if (stuckInQa > 0)
    reasons.push({ key: "blocked", label: `${stuckInQa} stuck in QA`, tone: "warning" });
  if (isMissingNextAction(row))
    reasons.push({ key: "missing-action", label: "Next action missing", tone: "warning" });
  if (isStaleAccount(row))
    reasons.push({
      key: "stale",
      label: `${row.days_since_movement}d without movement`,
      tone: "warning",
    });
  if (reasons.length === 0 && hasPendingActionWithUs(row))
    reasons.push({ key: "pending", label: "Next step with us", tone: "neutral" });
  return reasons;
}

export function needsOperationalAction(row: ClientRiskRow) {
  return needsActionReasons(row).length > 0;
}

/** Pipeline stages in delivery order; every active account sits in exactly one. */
export const PIPELINE_STAGES = [
  { key: "pending-access", label: "Pending access", stages: ["Pending access"] },
  { key: "product", label: "Product & test", stages: ["Product and test definition"] },
  { key: "page", label: "Page building", stages: ["Page building"] },
  { key: "tech", label: "Technical QA", stages: ["Technical QA"] },
  {
    key: "ads",
    label: "Creative & campaign",
    stages: ["Creative production", "Campaign setup"],
  },
  { key: "ready", label: "Ready to launch", stages: ["Ready to launch"] },
  { key: "verification", label: "Launch verification", stages: ["Launch verification"] },
  { key: "live", label: "Live", stages: ["Live"] },
  { key: "review", label: "Needs review", stages: ["Needs review"] },
] as const;

export type PipelineStageKey = (typeof PIPELINE_STAGES)[number]["key"];

export function pipelineStageFor(row: ClientRiskRow): PipelineStageKey | null {
  if (isInactiveAccount(row)) return null;
  const stage = operationStageFor(row);
  const match = PIPELINE_STAGES.find((item) => (item.stages as readonly string[]).includes(stage));
  if (match) return match.key;
  return row.status === "Live" ? "live" : "review";
}

export function isStaleAccount(row: ClientRiskRow) {
  return (
    !isInactiveAccount(row) && hasPendingChecklistWork(row) && row.days_since_movement >= STALE_DAYS
  );
}

const priorityRank: Record<ClientRiskRow["priority"], number> = {
  Critical: 4,
  High: 3,
  Medium: 2,
  Low: 1,
};

/** Stable daily-work ordering shared by every Action Queue view. */
export function compareOperationalRows(a: ClientRiskRow, b: ClientRiskRow) {
  const orderedSignals = [
    isOverdueAccount,
    (row: ClientRiskRow) => Boolean(row.blocker_notes?.trim()),
    (row: ClientRiskRow) => stuckInQaCount(row) > 0,
    isRowActionDueToday,
    isMissingNextAction,
    isStaleAccount,
  ];
  for (const signal of orderedSignals) {
    const delta = Number(signal(b)) - Number(signal(a));
    if (delta) return delta;
  }
  const priorityDelta = priorityRank[b.priority] - priorityRank[a.priority];
  if (priorityDelta) return priorityDelta;
  if (a.action_due_date && b.action_due_date)
    return a.action_due_date.localeCompare(b.action_due_date);
  if (a.action_due_date) return -1;
  if (b.action_due_date) return 1;
  return b.days_since_movement - a.days_since_movement;
}

/** Concrete reasons an account is on an attention list, ordered by urgency. */
export function riskSignals(row: ClientRiskRow): Array<{ label: string; tone: string }> {
  const signals: Array<{ label: string; tone: string }> = [];
  if (isInactiveAccount(row)) return signals;
  const critical = "bg-destructive-soft text-destructive";
  const warning = "bg-warning-soft text-warning";
  const neutral = "bg-muted text-muted-foreground";

  if (isRowActionOverdue(row)) signals.push({ label: "next action overdue", tone: critical });
  else if (isRowActionDueToday(row))
    signals.push({ label: "next action due today", tone: warning });
  const overdueSlots = overdueSlotCount(row);
  if (overdueSlots > 0)
    signals.push({
      label: `${overdueSlots} slot${overdueSlots > 1 ? "s" : ""} overdue`,
      tone: critical,
    });
  if (row.overdue_commitments > 0)
    signals.push({
      label: `${row.overdue_commitments} commitment${row.overdue_commitments > 1 ? "s" : ""} overdue`,
      tone: critical,
    });
  const stuckInQa = stuckInQaCount(row);
  if (stuckInQa > 0) signals.push({ label: `${stuckInQa} stuck in QA`, tone: warning });
  if (row.blocker_notes?.trim()) signals.push({ label: "blocked", tone: warning });
  if (isMissingNextAction(row)) signals.push({ label: "next action missing", tone: warning });
  if (row.latest_roas != null && row.latest_roas < ROAS_TARGET)
    signals.push({ label: `ROAS ${fmtRoas(row.latest_roas)}`, tone: warning });
  if (isStaleAccount(row))
    signals.push({ label: `${row.days_since_movement}d without movement`, tone: warning });
  if (row.products_filled === 0) signals.push({ label: "no tests running", tone: neutral });
  if (row.latest_period === null) signals.push({ label: "no report this month", tone: neutral });
  if (signals.length === 0 && nextActionFor(row))
    signals.push({ label: "next action ready", tone: neutral });

  return signals;
}

/**
 * Chip tone for the current stage. Terminal accounts follow their behavior, not their
 * display name, so a custom inactive status (e.g. "Offload") never reads as healthy.
 */
export function operationStageTone(stage: string, status: ClientStatus) {
  if (status === "Sleeping") return "bg-muted text-muted-foreground border-border";
  if (stage === "Ready to launch") return "bg-primary/10 text-primary border-primary/30";
  if (["Technical QA", "Launch verification"].includes(stage))
    return "bg-warning/15 text-warning border-warning/40";
  // A custom Live label (for example "Scaling") remains green, but a Live account
  // with pending checklist work uses the task stage tone instead of looking complete.
  if (status === "Live" && !Object.values(operationalStageLabel).includes(stage))
    return "bg-success/12 text-success border-success/30";
  return "bg-muted text-muted-foreground border-border";
}
