import { CLIENT_PHASES, type ClientPhase } from "../../lib/am.ts";
import {
  attentionReasons as reasonsFor,
  type AttentionReason,
  type ClientOverviewRow,
} from "./client-overview.ts";

/**
 * Overview and Pipeline helpers. They only read the flags computed by the
 * client_overview view (in_pipeline, is_paused, pipeline_column, ads_live,
 * attention_reasons); no rule is recomputed here.
 */

/** Pipeline columns: the 7 delivery stages plus Paused. */
export const PIPELINE_COLUMNS = CLIENT_PHASES;

type PipelineRow = Pick<ClientOverviewRow, "in_pipeline" | "pipeline_column">;

/** Churned clients left: they are out of the pipeline entirely. */
export function inPipeline<T extends Pick<ClientOverviewRow, "in_pipeline">>(rows: readonly T[]) {
  return rows.filter((row) => row.in_pipeline);
}

export function isPausedClient(row: Pick<ClientOverviewRow, "is_paused">) {
  return row.is_paused;
}

/** Column of a client on the board and in the stage distribution (null when churned). */
export function pipelineColumnFor(row: Pick<ClientOverviewRow, "pipeline_column">) {
  return row.pipeline_column;
}

/** Ads are live from stage 5 (Go live) onwards, while not paused (client_overview.ads_live). */
export function isAdsLive(row: Pick<ClientOverviewRow, "ads_live">) {
  return row.ads_live;
}

/** Count of clients per pipeline column, in board order. */
export function stageDistribution<T extends PipelineRow>(rows: readonly T[]) {
  const counts = new Map<ClientPhase, number>(PIPELINE_COLUMNS.map((phase) => [phase, 0]));
  for (const row of inPipeline(rows)) {
    const column = pipelineColumnFor(row);
    if (column) counts.set(column, (counts.get(column) ?? 0) + 1);
  }
  return PIPELINE_COLUMNS.map((phase) => ({ phase, count: counts.get(phase) ?? 0 }));
}

type AttentionRow = Pick<
  ClientOverviewRow,
  | "attention_reasons"
  | "assets_not_approved"
  | "missing_from_client"
  | "next_step"
  | "days_since_update"
>;

/** Why a client needs attention (labels for client_overview.attention_reasons). */
export function attentionReasons(row: AttentionRow): AttentionReason[] {
  return reasonsFor(row);
}

/** Clients that need attention, most reasons first, then the longest without update. */
export function needsAttention<T extends AttentionRow>(rows: readonly T[]) {
  return rows
    .map((row) => ({ row, reasons: attentionReasons(row) }))
    .filter((entry) => entry.reasons.length > 0)
    .sort(
      (a, b) =>
        b.reasons.length - a.reasons.length || b.row.days_since_update - a.row.days_since_update,
    );
}
