import {
  attentionReasons,
  hasReason,
  type ClientOverviewRow,
} from "../../portfolio/client-overview.ts";

/**
 * Action-queue helpers. Every rule (inactive, stalled, waiting on client, no
 * report, next step missing, risk score) comes from the client_overview view;
 * these functions only read its flags and reasons.
 */

/** Label of the current stage: "3/7 Approval", or the phase name when Paused. */
export function operationalStage(row: Pick<ClientOverviewRow, "phase" | "stage_number">) {
  return row.stage_number ? `${row.stage_number}/7 ${row.phase}` : row.phase;
}

export function nextActionFor(row: Pick<ClientOverviewRow, "is_inactive" | "next_step">) {
  if (row.is_inactive) return null;
  return row.next_step?.trim() || null;
}

/** Inactive accounts (paused or churned) keep their history, but never generate work. */
export function isInactiveAccount(row: Pick<ClientOverviewRow, "is_inactive">) {
  return row.is_inactive;
}

export function isWaitingOnClient(row: Pick<ClientOverviewRow, "attention_reasons">) {
  return hasReason(row, "waiting_on_client");
}

export function isMissingNextAction(row: Pick<ClientOverviewRow, "attention_reasons">) {
  return hasReason(row, "no_next_step");
}

export function isStaleAccount(row: Pick<ClientOverviewRow, "is_stalled">) {
  return row.is_stalled;
}

export function isMissingReport(row: Pick<ClientOverviewRow, "attention_reasons">) {
  return hasReason(row, "no_report");
}

export type NeedsActionReason = {
  key: string;
  label: string;
  tone: "critical" | "warning" | "neutral";
};

/** Every reason an active account needs attention (same list as the Overview). */
export function needsActionReasons(row: ClientOverviewRow): NeedsActionReason[] {
  const reasons: NeedsActionReason[] = attentionReasons(row);
  if (reasons.length === 0 && nextActionFor(row))
    reasons.push({ key: "pending", label: "Next step ready", tone: "neutral" });
  return reasons;
}

export function needsOperationalAction(row: Pick<ClientOverviewRow, "needs_attention">) {
  return row.needs_attention;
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

export function pipelineStageFor(
  row: Pick<ClientOverviewRow, "is_inactive" | "pipeline_column">,
): PipelineStageKey | null {
  if (row.is_inactive || !row.pipeline_column || row.pipeline_column === "Paused") return null;
  return row.pipeline_column;
}

/** Stable daily-work ordering: the database risk score, then the longest without update. */
export function compareOperationalRows(a: ClientOverviewRow, b: ClientOverviewRow) {
  return b.risk_score - a.risk_score || b.days_since_update - a.days_since_update;
}

/** Concrete reasons an account is on an attention list, ordered by urgency. */
export function riskSignals(row: ClientOverviewRow): Array<{ label: string; tone: string }> {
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
export function operationStageTone(
  row: Pick<ClientOverviewRow, "is_inactive" | "ads_live" | "phase">,
) {
  if (row.is_inactive) return "bg-grey-soft text-muted-foreground border-border";
  if (row.ads_live) return "bg-success-soft text-success border-success/30";
  if (row.phase === "Approval") return "bg-warning-soft text-warning border-warning/40";
  if (row.phase === "Onboarding") return "bg-info-soft text-info border-info/30";
  return "bg-violet-soft text-violet border-violet/30";
}
