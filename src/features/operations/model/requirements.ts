import type { Database, Tables } from "@/integrations/supabase/types";
import { CLIENT_PHASES } from "../../../lib/am.ts";

/**
 * Stage requirements (migration 0014): each delivery stage has an admin-managed
 * list of requirements (table stage_requirements), and every client has one row
 * per requirement (table client_requirements, created by database triggers).
 * When every active requirement of the client's current stage is Approved, the
 * database moves the client to the next stage. Counts used by indicators
 * (stage_requirements_done / _total, assets_*) come from client_overview; the
 * helpers here only order and group rows for display. Pure, so tests can run
 * with `node --experimental-strip-types`.
 */

type Enums = Database["public"]["Enums"];

export type RequirementStatus = Enums["asset_status"];
export type RequirementStage = Exclude<Enums["client_phase"], "Paused">;

export type StageRequirement = Tables<"stage_requirements">;

/**
 * A client_requirements_scoped row (migration 0027) with its catalog entry.
 * `applies` comes from the database: false when the requirement doesn't apply
 * to the client's close model (see ./close-model-scope.ts).
 */
export type ClientRequirement = Tables<"client_requirements"> & {
  applies: boolean;
  stage_requirements: StageRequirement | null;
};

/** A client requirement whose catalog entry is known and active. */
export type ActiveClientRequirement = Tables<"client_requirements"> & {
  applies: boolean;
  stage_requirements: StageRequirement;
};

/** The 7 delivery stages that can have requirements (never Paused), in order. */
export const REQUIREMENT_STAGES = CLIENT_PHASES.filter(
  (phase): phase is RequirementStage => phase !== "Paused",
);

export function stageIndex(stage: string) {
  return REQUIREMENT_STAGES.indexOf(stage as RequirementStage);
}

export function isRequirementStage(stage: string | null | undefined): stage is RequirementStage {
  return stage != null && stageIndex(stage) >= 0;
}

function compareRequirements(
  a: Pick<StageRequirement, "stage" | "sort_order" | "name">,
  b: Pick<StageRequirement, "stage" | "sort_order" | "name">,
) {
  return (
    stageIndex(a.stage) - stageIndex(b.stage) ||
    a.sort_order - b.sort_order ||
    a.name.localeCompare(b.name)
  );
}

/** Active catalog entries in stage order, then sort_order, then name. */
export function activeRequirements(requirements: readonly StageRequirement[] | undefined) {
  return (requirements ?? [])
    .filter(
      (requirement) => requirement.archived_at === null && isRequirementStage(requirement.stage),
    )
    .sort(compareRequirements);
}

export type StageGroup<T> = { stage: RequirementStage; items: T[] };

/**
 * Groups items by stage in stage order. Every one of the 7 stages is returned
 * (with an empty list when it has none) unless `skipEmpty` is set. Items keep
 * their relative order, so sort them first.
 */
export function groupByStage<T>(
  items: readonly T[],
  stageOf: (item: T) => string,
  { skipEmpty = false }: { skipEmpty?: boolean } = {},
): StageGroup<T>[] {
  const groups = REQUIREMENT_STAGES.map((stage) => ({ stage, items: [] as T[] }));
  for (const item of items) {
    const index = stageIndex(stageOf(item));
    if (index >= 0) groups[index]!.items.push(item);
  }
  return skipEmpty ? groups.filter((group) => group.items.length > 0) : groups;
}

/** Active catalog entries grouped by stage (the Assets grid columns, Settings tabs). */
export function groupRequirementsByStage(
  requirements: readonly StageRequirement[] | undefined,
  options?: { skipEmpty?: boolean },
) {
  return groupByStage(
    activeRequirements(requirements),
    (requirement) => requirement.stage,
    options,
  );
}

/** Drops rows whose requirement is archived (or missing) and sorts the rest in stage order. */
export function activeClientRequirements(
  rows: readonly ClientRequirement[] | undefined,
): ActiveClientRequirement[] {
  return (rows ?? [])
    .filter(
      (row): row is ActiveClientRequirement =>
        row.stage_requirements !== null &&
        row.stage_requirements.archived_at === null &&
        isRequirementStage(row.stage_requirements.stage),
    )
    .sort((a, b) => compareRequirements(a.stage_requirements, b.stage_requirements));
}

/** One client's active requirements grouped by stage (client page and inspector). */
export function groupClientRequirements(rows: readonly ClientRequirement[] | undefined) {
  return groupByStage(activeClientRequirements(rows), (row) => row.stage_requirements.stage);
}

/** client_id -> requirement_id -> row, for the Assets grid cells. */
export function indexClientRequirements(rows: readonly ClientRequirement[] | undefined) {
  const byClient = new Map<string, Map<string, ActiveClientRequirement>>();
  for (const row of activeClientRequirements(rows)) {
    let byRequirement = byClient.get(row.client_id);
    if (!byRequirement) {
      byRequirement = new Map();
      byClient.set(row.client_id, byRequirement);
    }
    byRequirement.set(row.requirement_id, row);
  }
  return byClient;
}

/** "3 of 4 approved" style count for a list of rows (display of one group only). */
export function approvedCount(rows: ReadonlyArray<{ status: RequirementStatus }>) {
  return rows.filter((row) => row.status === "Approved").length;
}

/** The stage after `stage`, or null for Scale. */
export function nextStage(stage: RequirementStage): RequirementStage | null {
  return REQUIREMENT_STAGES[stageIndex(stage) + 1] ?? null;
}

/** Shown wherever a stage has no active requirements. */
export const NO_REQUIREMENTS_TEXT = "No requirements. Clients move past this stage manually.";

/** Accepts "drive.google.com/..." as well as full URLs; anything else is not a link. */
export function linkHref(value: string) {
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  if (/^[\w-]+(\.[\w-]+)+(\/|$)/.test(trimmed)) return `https://${trimmed}`;
  return null;
}
