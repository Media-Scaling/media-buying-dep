import type { AppliesToDraft } from "./close-model-scope.ts";
import type { ActiveClientRequirement } from "./requirements.ts";

/**
 * Hints shown when a change hides requirements or moves a client. They only
 * inform: the database decides what applies (0027) and when a client moves
 * (0014). Pure, so tests run with `node --experimental-strip-types`.
 */

type WorkRow = Pick<ActiveClientRequirement, "status" | "link" | "notes">;

/** Someone already worked on it: any status but Not started, a link or a note. */
export function hasWork(row: WorkRow) {
  return row.status !== "Not started" || Boolean(row.link?.trim()) || Boolean(row.notes?.trim());
}

function workLabel(row: WorkRow) {
  return row.status === "Not started" ? "link or note" : row.status;
}

/** First names of a list, then "and N more". */
function listed(items: readonly string[], max = 5) {
  if (items.length <= max) return items.join(", ");
  return `${items.slice(0, max).join(", ")} and ${items.length - max} more`;
}

type HintClient = {
  client_id: string;
  name: string;
  business: string | null;
  close_model_id: string | null;
  is_paused: boolean;
  in_pipeline: boolean;
};

/**
 * Clients (paused included, churned left out) that have work on a requirement
 * and stop seeing it with this "Applies to" draft, as "Name (Sent, paused)".
 * `rows` are the rows that apply now. Saving a list keeps the tags of archived
 * close models, so their clients keep the requirement.
 */
export function clientsLosingWork({
  requirementId,
  draft,
  tagged,
  closeModels,
  clients,
  rows,
}: {
  requirementId: string;
  draft: AppliesToDraft;
  tagged: readonly string[] | undefined;
  closeModels: ReadonlyArray<{ id: string; archived_at: string | null }>;
  clients: readonly HintClient[] | undefined;
  rows: readonly ActiveClientRequirement[] | undefined;
}): string[] {
  if (draft.mode === "all") return [];
  const archived = new Set(
    closeModels.filter((model) => model.archived_at !== null).map((model) => model.id),
  );
  const kept = new Set([...draft.selected, ...(tagged ?? []).filter((id) => archived.has(id))]);
  const byId = new Map((clients ?? []).map((client) => [client.client_id, client]));
  return (rows ?? [])
    .flatMap((row) => {
      if (row.requirement_id !== requirementId || !row.applies || !hasWork(row)) return [];
      const client = byId.get(row.client_id);
      if (!client?.in_pipeline) return [];
      if (client.close_model_id && kept.has(client.close_model_id)) return [];
      const details = client.is_paused ? `${workLabel(row)}, paused` : workLabel(row);
      return [`${client.business?.trim() || client.name} (${details})`];
    })
    .sort((a, b) => a.localeCompare(b));
}

export function clientsLosingWorkText(clients: readonly string[]) {
  const one = clients.length === 1;
  return `${clients.length} client${one ? "" : "s"} already ${one ? "has" : "have"} work on this and will stop seeing it: ${listed(clients)}.`;
}

/**
 * Requirements with work that applied before a client's close model changed and
 * don't apply after it, as "Name (Sent)". Both lists come from the database.
 */
export function requirementsLost(
  before: readonly ActiveClientRequirement[] | undefined,
  after: readonly ActiveClientRequirement[] | undefined,
): string[] {
  const hidden = new Set((after ?? []).filter((row) => !row.applies).map((row) => row.id));
  return (before ?? [])
    .filter((row) => row.applies && hidden.has(row.id) && hasWork(row))
    .map((row) => `${row.stage_requirements.name} (${workLabel(row)})`);
}

export function requirementsLostText(requirements: readonly string[]) {
  return `${listed(requirements)}. The statuses are kept and come back if you change the close model back.`;
}

/** A stage the viewer may have just completed: client id -> phase at the approval. */
export type PendingMoves = Map<string, { phase: string; until: number }>;

/**
 * Clients whose stage changed after an approval in this tab. Settled and
 * expired entries are removed from `pending`.
 */
export function takeStageMoves(
  pending: PendingMoves,
  clients: ReadonlyArray<{
    client_id: string;
    name: string;
    business: string | null;
    phase: string;
  }>,
  now: number,
) {
  const moves: Array<{ client: string; phase: string }> = [];
  for (const client of clients) {
    const entry = pending.get(client.client_id);
    if (!entry) continue;
    const expired = now > entry.until;
    if (!expired && client.phase === entry.phase) continue;
    pending.delete(client.client_id);
    if (!expired)
      moves.push({ client: client.business?.trim() || client.name, phase: client.phase });
  }
  return moves;
}
