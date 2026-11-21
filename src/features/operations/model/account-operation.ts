import { STALE_DAYS, isInactiveStatus, type ClientRiskRow } from "../../../lib/am.ts";

/** Phases where ads are running and a monthly report is expected. */
export const LIVE_PHASES = ["Go live", "Optimize", "Scale"] as const;

export function isLivePhase(phase: ClientRiskRow["phase"] | null | undefined) {
  return (LIVE_PHASES as readonly string[]).includes(phase ?? "");
}

/** Label of the current stage: "3/7 Approval", or the phase name when Paused. */
export function operationalStage(row: Pick<ClientRiskRow, "phase" | "stage_number">) {
  return row.stage_number ? `${row.stage_number}/7 ${row.phase}` : row.phase;
}

export function nextActionFor(row: Pick<ClientRiskRow, "status" | "next_step">) {
  if (isInactiveStatus(row.status)) return null;
  return row.next_step?.trim() || null;
}

/** Inactive accounts keep their history, but they never generate work or indicators. */
export function isInactiveAccount(row: Pick<ClientRiskRow, "status">) {
  return isInactiveStatus(row.status);
}

export function isWaitingOnClient(row: Pick<ClientRiskRow, "missing_from_client">) {
  return Boolean(row.missing_from_client?.trim());
}

export function isMissingNextAction(row: ClientRiskRow) {
  return !isInactiveAccount(row) && !nextActionFor(row);
}

export function isStaleAccount(row: ClientRiskRow) {
  return !isInactiveAccount(row) && row.days_since_update >= STALE_DAYS;
}

export function isMissingReport(row: ClientRiskRow) {
  return !isInactiveAccount(row) && isLivePhase(row.phase) && row.latest_period === null;
}

export type NeedsActionReason = {
  key: "not-approved" | "missing-info" | "missing-action" | "stale" | "no-report" | "pending";
  label: string;
  tone: "critical" | "warning" | "neutral";
};

/** Every reason an active account needs attention, most urgent first. */
export function needsActionReasons(row: ClientRiskRow): NeedsActionReason[] {
  if (isInactiveAccount(row)) return [];
  const reasons: NeedsActionReason[] = [];
  if (row.assets_not_approved > 0)
    reasons.push({
      key: "not-approved",
      label: `${row.assets_not_approved} asset${row.assets_not_approved > 1 ? "s" : ""} not approved`,
      tone: "critical",
    });
  if (isWaitingOnClient(row))
    reasons.push({ key: "missing-info", label: "Missing from client", tone: "warning" });
  if (row.onboarding_form === "Missing Info")
    reasons.push({ key: "missing-info", label: "Onboarding form incomplete", tone: "warning" });
  if (isMissingReport(row))
    reasons.push({ key: "no-report", label: "No report this month", tone: "warning" });
  if (isMissingNextAction(row))
    reasons.push({ key: "missing-action", label: "Next step missing", tone: "warning" });
  if (isStaleAccount(row))
    reasons.push({
      key: "stale",
      label: `${row.days_since_update}d without update`,
      tone: "warning",
    });
  if (reasons.length === 0 && nextActionFor(row))
    reasons.push({ key: "pending", label: "Next step ready", tone: "neutral" });
  return reasons;
}

export function needsOperationalAction(row: ClientRiskRow) {
  return needsActionReasons(row).some((reason) => reason.key !== "pending");
}

/** Pipeline columns: the 7 delivery stages. Inactive accounts sit in none. */
export const PIPELINE_STAGES = [
  { key: "Onboarding", label: "1 Onboarding" },
  { key: "Build", label: "2 Build" },
  { key: "Approval", label: "3 Approval" },
  { key: "Editing", label: "4 Editing" },
  { key: "Go live", label: "5 Go live" },
  { key: "Optimize", label: "6 Optimize" },
  { key: "Scale", label: "7 Scale" },
] as const;

export type PipelineStageKey = (typeof PIPELINE_STAGES)[number]["key"];

export function pipelineStageFor(row: ClientRiskRow): PipelineStageKey | null {
  if (isInactiveAccount(row) || row.phase === "Paused") return null;
  return row.phase;
}

/** Stable daily-work ordering shared by every Action Queue view. */
export function compareOperationalRows(a: ClientRiskRow, b: ClientRiskRow) {
  const orderedSignals = [
    (row: ClientRiskRow) => row.assets_not_approved > 0,
    isWaitingOnClient,
    isMissingReport,
    isMissingNextAction,
    isStaleAccount,
  ];
  for (const signal of orderedSignals) {
    const delta = Number(signal(b)) - Number(signal(a));
    if (delta) return delta;
  }
  const riskDelta = b.risk_score - a.risk_score;
  if (riskDelta) return riskDelta;
  return b.days_since_update - a.days_since_update;
}

/** Concrete reasons an account is on an attention list, ordered by urgency. */
export function riskSignals(row: ClientRiskRow): Array<{ label: string; tone: string }> {
  const tones = {
    critical: "bg-warning-soft text-warning",
    warning: "bg-warning-soft text-warning",
    neutral: "bg-grey-soft text-muted-foreground",
  } as const;
  return needsActionReasons(row).map((reason) => ({
    label: reason.label,
    tone: tones[reason.tone],
  }));
}

/** Chip tone for the current stage. */
export function operationStageTone(row: Pick<ClientRiskRow, "phase" | "status">) {
  if (isInactiveStatus(row.status) || row.phase === "Paused")
    return "bg-grey-soft text-muted-foreground border-border";
  if (isLivePhase(row.phase)) return "bg-success-soft text-success border-success/30";
  if (row.phase === "Approval") return "bg-warning-soft text-warning border-warning/40";
  if (row.phase === "Onboarding") return "bg-info-soft text-info border-info/30";
  return "bg-violet-soft text-violet border-violet/30";
}
