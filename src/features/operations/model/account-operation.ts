import type { ClientOverviewRow } from "../../portfolio/client-overview.ts";

/**
 * Stage label helpers. Every rule (stage number, paused) comes from the
 * client_overview view; these functions only read its fields. The action
 * queue that used the other helpers was retired in C21.
 */

/** Label of the current stage: "3/7 Approval", or the phase name when Paused. */
export function operationalStage(row: Pick<ClientOverviewRow, "phase" | "stage_number">) {
  return row.stage_number ? `${row.stage_number}/7 ${row.phase}` : row.phase;
}
