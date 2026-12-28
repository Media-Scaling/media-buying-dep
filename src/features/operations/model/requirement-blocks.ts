import type { ActiveClientRequirement, StageGroup, StageRequirement } from "./requirements.ts";

/**
 * Clients > Requirements: one block per close model, each with its own
 * columns. A block shows only the requirements that apply to its clients
 * (`applies`, decided by the database since 0027), so no cell is ever "N/A".
 * Pure, so tests run with `node --experimental-strip-types`.
 */

/** Block key and filter value of clients without a close model (legacy clients). */
export const NO_CLOSE_MODEL = "none";
export const NO_CLOSE_MODEL_LABEL = "No close model";

type BlockClient = { close_model_id: string | null; close_model_name: string | null };

type BlockRow = {
  client: BlockClient;
  /** requirement_id -> the client's row (null while its rows are being created). */
  requirements: ReadonlyMap<string, ActiveClientRequirement> | null;
};

export type RequirementBlock<T extends BlockRow> = {
  /** Close model id, or NO_CLOSE_MODEL. */
  key: string;
  name: string;
  rows: T[];
  /** The block's columns by stage; stages without columns are left out. */
  groups: StageGroup<StageRequirement>[];
  requirementCount: number;
  /** Cells of the visible columns with this status. */
  notApproved: number;
  waiting: number;
};

export type RowProgress = { total: number; approved: number; waiting: number; notApproved: number };

/**
 * Counts of one client's requirements that apply, in one stage or ("") in every
 * stage. The Approved column and the Show filter use it, so they always match
 * the columns on screen.
 */
export function rowProgress(row: Pick<BlockRow, "requirements">, stage = ""): RowProgress {
  const counts: RowProgress = { total: 0, approved: 0, waiting: 0, notApproved: 0 };
  for (const item of row.requirements?.values() ?? []) {
    if (!item.applies || (stage && item.stage_requirements.stage !== stage)) continue;
    counts.total += 1;
    if (item.status === "Approved") counts.approved += 1;
    else if (item.status === "Sent") counts.waiting += 1;
    else if (item.status === "Not approved") counts.notApproved += 1;
  }
  return counts;
}

export function closeModelKey(client: Pick<BlockClient, "close_model_id">) {
  return client.close_model_id ?? NO_CLOSE_MODEL;
}

/**
 * Splits the rows into blocks, in the order of the close model list; clients
 * without a close model come last. Rows keep their order. `stage` ("" = every
 * stage) limits the columns, never the clients.
 */
export function requirementBlocks<T extends BlockRow>(
  rows: readonly T[],
  groups: readonly StageGroup<StageRequirement>[],
  closeModels: ReadonlyArray<{ id: string }> | undefined,
  stage = "",
): RequirementBlock<T>[] {
  const byModel = new Map<string, T[]>();
  for (const row of rows) {
    const key = closeModelKey(row.client);
    const list = byModel.get(key);
    if (list) list.push(row);
    else byModel.set(key, [row]);
  }
  const position = new Map((closeModels ?? []).map((model, index) => [model.id, index]));
  const rank = (key: string) =>
    key === NO_CLOSE_MODEL ? Number.POSITIVE_INFINITY : (position.get(key) ?? 100_000);

  return [...byModel]
    .map(([key, members]) => {
      const columns = groups
        .filter((group) => !stage || group.stage === stage)
        .map((group) => ({
          ...group,
          items: group.items.filter((item) =>
            members.some((row) => row.requirements?.get(item.id)?.applies),
          ),
        }))
        .filter((group) => group.items.length > 0);
      const ids = columns.flatMap((group) => group.items.map((item) => item.id));
      const cells = members.flatMap((row) => ids.map((id) => row.requirements?.get(id)?.status));
      return {
        key,
        name:
          key === NO_CLOSE_MODEL
            ? NO_CLOSE_MODEL_LABEL
            : (members[0]!.client.close_model_name ?? "Unknown close model"),
        rows: members,
        groups: columns,
        requirementCount: ids.length,
        notApproved: cells.filter((status) => status === "Not approved").length,
        waiting: cells.filter((status) => status === "Sent").length,
      };
    })
    .sort((a, b) => {
      const [left, right] = [rank(a.key), rank(b.key)];
      return left === right ? a.name.localeCompare(b.name) : left - right;
    });
}

/** Close model filter: the models of these clients, in block order. */
export function closeModelFilterOptions(
  clients: readonly BlockClient[],
  closeModels: ReadonlyArray<{ id: string }> | undefined,
) {
  const rows = clients.map((client) => ({ client, requirements: null }));
  return requirementBlocks(rows, [], closeModels).map((block) => ({
    value: block.key,
    label: block.name,
  }));
}
