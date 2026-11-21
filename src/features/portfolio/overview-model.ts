import { CLIENT_PHASES, type ClientPhase, type ClientRiskRow } from "../../lib/am.ts";

/** Days without an update before a client shows as stalled on the Overview. */
export const OVERVIEW_STALL_DAYS = 7;

/** Pipeline columns: the 7 delivery stages plus Paused. */
export const PIPELINE_COLUMNS = CLIENT_PHASES;

type OverviewRow = Pick<
  ClientRiskRow,
  | "client_id"
  | "status"
  | "phase"
  | "stage_number"
  | "assets_not_approved"
  | "missing_from_client"
  | "next_step"
  | "days_since_update"
>;

/** Churned clients left: they are out of the pipeline entirely. */
export function inPipeline<T extends Pick<ClientRiskRow, "status">>(rows: readonly T[]) {
  return rows.filter((row) => row.status !== "Churn");
}

/** Paused phase or a Paused status: the client sits in the Paused column. */
export function isPausedClient(row: Pick<ClientRiskRow, "status" | "phase">) {
  return row.phase === "Paused" || row.status === "Paused";
}

/** Column of a client on the board and in the stage distribution. */
export function pipelineColumnFor(row: Pick<ClientRiskRow, "status" | "phase">): ClientPhase {
  return isPausedClient(row) ? "Paused" : row.phase;
}

/** Ads are live from stage 5 (Go live) onwards, while not paused. */
export function isAdsLive(row: Pick<ClientRiskRow, "status" | "phase" | "stage_number">) {
  return !isPausedClient(row) && (row.stage_number ?? 0) >= 5;
}

/** Count of clients per pipeline column, in board order. */
export function stageDistribution<T extends Pick<ClientRiskRow, "status" | "phase">>(
  rows: readonly T[],
) {
  const counts = new Map<ClientPhase, number>(PIPELINE_COLUMNS.map((phase) => [phase, 0]));
  for (const row of inPipeline(rows)) {
    const column = pipelineColumnFor(row);
    counts.set(column, (counts.get(column) ?? 0) + 1);
  }
  return PIPELINE_COLUMNS.map((phase) => ({ phase, count: counts.get(phase) ?? 0 }));
}

const WAITING_PATTERN = /\b(wait|waiting|awaiting|pending|blocked|chase|follow[- ]?up)\b/i;

export type AttentionReason = {
  key: "waiting-client" | "waiting-next-step" | "not-approved" | "stalled";
  label: string;
};

/**
 * Why a client is on the "Needs attention" list: something is missing from
 * the client, the next step is waiting on someone, an asset was not
 * approved, or nothing changed for 7+ days. Paused and churned clients never
 * appear.
 */
export function attentionReasons(row: OverviewRow): AttentionReason[] {
  if (isPausedClient(row) || row.status === "Churn") return [];
  const reasons: AttentionReason[] = [];
  const missing = row.missing_from_client?.trim();
  if (missing) reasons.push({ key: "waiting-client", label: `Waiting on client: ${missing}` });
  const nextStep = row.next_step?.trim();
  if (nextStep && WAITING_PATTERN.test(nextStep))
    reasons.push({ key: "waiting-next-step", label: `Next step waiting: ${nextStep}` });
  if (row.assets_not_approved > 0)
    reasons.push({
      key: "not-approved",
      label: `${row.assets_not_approved} asset${row.assets_not_approved === 1 ? "" : "s"} not approved`,
    });
  if (row.days_since_update >= OVERVIEW_STALL_DAYS)
    reasons.push({ key: "stalled", label: `No update in ${row.days_since_update} days` });
  return reasons;
}

/** Clients that need attention, most reasons first, then the longest without update. */
export function needsAttention<T extends OverviewRow>(rows: readonly T[]) {
  return rows
    .map((row) => ({ row, reasons: attentionReasons(row) }))
    .filter((entry) => entry.reasons.length > 0)
    .sort(
      (a, b) =>
        b.reasons.length - a.reasons.length || b.row.days_since_update - a.row.days_since_update,
    );
}
