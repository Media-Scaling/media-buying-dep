import type { ClientOverviewRow } from "./client-overview.ts";

/**
 * All clients: the Status and Stage filters and the big numbers. Active, Paused
 * and Churned follow the flags of client_overview (docs/DATA_MODEL.md section
 * 2), not the name of the catalog status: a client is paused by its status or
 * by its stage. Pure, so tests run with `node --experimental-strip-types`.
 */

export const CLIENT_STATE_FILTERS = [
  { value: "active", label: "Active" },
  { value: "paused", label: "Paused" },
  { value: "churned", label: "Churned" },
] as const;

type StateRow = Pick<ClientOverviewRow, "status_id" | "is_paused" | "is_churned" | "is_inactive">;
type StatusOption = { id: string; name: string; is_default: boolean; is_active: boolean };

/**
 * Active, Paused and Churned, then the statuses added in Settings. The default
 * catalog statuses are left out: the first three replace them, and Onboarding
 * is a stage.
 */
export function clientStatusFilterOptions(statuses: readonly StatusOption[] | undefined) {
  return [
    ...CLIENT_STATE_FILTERS,
    ...(statuses ?? [])
      .filter((status) => !status.is_default)
      .map((status) => ({
        value: status.id,
        label: `${status.name}${status.is_active ? "" : " (archived)"}`,
      })),
  ];
}

/** `filter`: "" (every client), a CLIENT_STATE_FILTERS value or a status id. */
export function matchesClientStatusFilter(row: StateRow, filter: string) {
  switch (filter) {
    case "":
      return true;
    case "active":
      return !row.is_inactive;
    case "paused":
      return row.is_paused && !row.is_churned;
    case "churned":
      return row.is_churned;
    default:
      return row.status_id === filter;
  }
}

/** Stage filter: a paused client is in Paused, as on the Pipeline board. */
export function matchesClientStageFilter(
  row: Pick<ClientOverviewRow, "phase" | "is_paused">,
  filter: string,
) {
  return !filter || (row.is_paused ? "Paused" : row.phase) === filter;
}

/**
 * Big numbers of the clients on screen. The indicators count active clients
 * only, unless the filters leave no active client.
 */
export function clientsSummary(
  rows: ReadonlyArray<
    Pick<
      ClientOverviewRow,
      "is_inactive" | "is_paused" | "is_churned" | "assets_pct" | "assets_done" | "ads_live"
    >
  >,
) {
  const active = rows.filter((row) => !row.is_inactive);
  const base = active.length > 0 ? active : rows;
  const churned = rows.filter((row) => row.is_churned).length;
  const parts = [`${active.length} active`, `${rows.length - active.length - churned} paused`];
  if (churned > 0) parts.push(`${churned} churned`);
  return {
    total: rows.length,
    breakdown: parts.join(", "),
    avg: base.length
      ? Math.round(base.reduce((sum, row) => sum + row.assets_pct, 0) / base.length)
      : 0,
    live: base.filter((row) => row.ads_live).length,
    notStarted: base.filter((row) => row.assets_done === 0).length,
    basis: active.length > 0 ? "active clients" : "clients shown",
  };
}
