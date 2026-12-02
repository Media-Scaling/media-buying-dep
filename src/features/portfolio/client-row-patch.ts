import type { TablesUpdate } from "@/integrations/supabase/types";
import type { ClientOverviewRow } from "./client-overview.ts";

/**
 * Optimistic client edits (C22): applies a saved `clients` payload to cached
 * client_overview rows so the screens show the new value before the refetch.
 * Only columns the row already has are copied, and list fields (status, CP,
 * niche, close model, CRM) also get their display name when the list is in
 * the cache. Derived indicators (stage number, progress, flags) are left as
 * they are: the background refetch from the view replaces the whole row. Pure,
 * so tests run with `node --experimental-strip-types`.
 */

type NamedEntry = { id: string; name: string };
type StatusEntry = NamedEntry & {
  key: string;
  color: string;
  behavior: ClientOverviewRow["status_behavior"];
};

/** The cached lists that hold display names; any of them may be missing. */
export type ClientRowLookups = {
  statuses?: readonly StatusEntry[] | undefined;
  clientPartners?: readonly NamedEntry[] | undefined;
  niches?: readonly NamedEntry[] | undefined;
  closeModels?: readonly NamedEntry[] | undefined;
  crms?: readonly NamedEntry[] | undefined;
};

type NameField = "client_partner" | "niche_name" | "close_model_name" | "crm_name";

/** List fields whose display name lives in another column of the row. */
const NAMED_FIELDS: Array<{
  id: "client_partner_id" | "niche_id" | "close_model_id" | "crm_id";
  name: NameField;
  list: keyof Omit<ClientRowLookups, "statuses">;
}> = [
  { id: "client_partner_id", name: "client_partner", list: "clientPartners" },
  { id: "niche_id", name: "niche_name", list: "niches" },
  { id: "close_model_id", name: "close_model_name", list: "closeModels" },
  { id: "crm_id", name: "crm_name", list: "crms" },
];

export function patchClientRow(
  row: ClientOverviewRow,
  payload: TablesUpdate<"clients">,
  lookups: ClientRowLookups = {},
): ClientOverviewRow {
  const next: Record<string, unknown> = { ...row };
  for (const [key, value] of Object.entries(payload)) {
    if (value !== undefined && key in row) next[key] = value;
  }

  for (const field of NAMED_FIELDS) {
    if (!(field.id in payload)) continue;
    const id = payload[field.id];
    if (!id) {
      next[field.name] = null;
      continue;
    }
    const entry = lookups[field.list]?.find((item) => item.id === id);
    // Unknown list: keep the old name; the refetch brings the right one.
    if (entry) next[field.name] = entry.name;
  }

  if (payload.status_id) {
    const status = lookups.statuses?.find((item) => item.id === payload.status_id);
    if (status) {
      next["status_key"] = status.key;
      next["status_name"] = status.name;
      next["status_color"] = status.color;
      next["status_behavior"] = status.behavior;
    }
  }

  return next as ClientOverviewRow;
}

/** Patches the rows of the given clients; returns the same array when none match. */
export function patchClientRows(
  rows: readonly ClientOverviewRow[],
  clientIds: ReadonlySet<string>,
  payload: TablesUpdate<"clients">,
  lookups: ClientRowLookups = {},
): ClientOverviewRow[] {
  let changed = false;
  const next = rows.map((row) => {
    if (!clientIds.has(row.client_id)) return row;
    changed = true;
    return patchClientRow(row, payload, lookups);
  });
  return changed ? next : (rows as ClientOverviewRow[]);
}
