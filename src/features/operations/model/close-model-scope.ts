import type { Tables } from "@/integrations/supabase/types";
import type {
  ActiveClientRequirement,
  ClientRequirement,
  RequirementStage,
  StageRequirement,
} from "./requirements.ts";
import { activeClientRequirements, groupByStage } from "./requirements.ts";

/**
 * Requirements by close model (migration 0027). A stage requirement applies to
 * every close model (no tags) or only to the close models tagged on it
 * (table stage_requirement_close_models). A client sees, counts and
 * auto-advances only on the requirements that apply to its close model. The
 * database decides applicability (view client_requirements_scoped, column
 * `applies`); the helpers here only shape rows for display. Pure, so tests run
 * with `node --experimental-strip-types`.
 */

/** One tag: the requirement applies to this close model (stage_requirement_close_models). */
export type RequirementCloseModelTag = Tables<"stage_requirement_close_models">;

/** One row of the close_model_checklists view. */
export type CloseModelChecklist = {
  close_model_id: string;
  /** Active requirements that apply to this close model. */
  requirement_count: number;
  /** Clients the caller can see with this close model. */
  client_count: number;
};

/**
 * A client_requirements_scoped row: client_requirements plus `applies`. The
 * generated view type marks every column nullable; the view is a plain select
 * of client_requirements, so the table's types hold.
 */
export type ScopedClientRequirementRow = Tables<"client_requirements"> & { applies: boolean };

type NamedCloseModel = { id: string; name: string; archived_at: string | null };

/** Shown on New client, on the import and in the database error. */
export const CLOSE_MODEL_REQUIRED_MESSAGE =
  "Choose a close model. It decides the client's checklist.";

/**
 * New client form error for missing required fields. A missing close model
 * gets its own sentence (it decides the checklist); `labels` are the other
 * missing fields.
 */
export function missingFieldsMessage(labels: readonly string[], closeModelMissing: boolean) {
  const fill = labels.length > 0 ? `Fill in ${labels.join(", ")}.` : "";
  if (!closeModelMissing) return fill;
  return fill ? `${fill} ${CLOSE_MODEL_REQUIRED_MESSAGE}` : CLOSE_MODEL_REQUIRED_MESSAGE;
}

/** Applies-to editor helper text. */
export const APPLIES_TO_HELP =
  "Clients of the unchecked close models stop seeing it. Their statuses stay in history. No client changes stage now.";

/** Client page warning when the client has no close model (legacy clients). */
export const NO_CLOSE_MODEL_TITLE = "Set close model";
export const NO_CLOSE_MODEL_TEXT =
  "This client sees only the requirements set to All close models until a close model is set.";

/** requirement_id -> tagged close model ids (no entry = applies to all close models). */
export function tagsByRequirement(tags: readonly RequirementCloseModelTag[] | undefined) {
  const map = new Map<string, string[]>();
  for (const tag of tags ?? []) {
    const list = map.get(tag.requirement_id);
    if (list) list.push(tag.close_model_id);
    else map.set(tag.requirement_id, [tag.close_model_id]);
  }
  return map;
}

export type AppliesToSummary =
  { kind: "all" } | { kind: "only"; names: string[] } | { kind: "all-except"; names: string[] };

/**
 * What the "Applies to" column shows for one requirement. No tags: all close
 * models. When the tags cover every active close model except fewer than they
 * include, the short form "All except X" is used. Tags of archived close
 * models are listed as "(archived)" and never count for the short form. Names
 * follow the close model list order.
 */
export function appliesToSummary(
  taggedIds: readonly string[] | undefined,
  closeModels: readonly NamedCloseModel[] | undefined,
): AppliesToSummary {
  if (!taggedIds || taggedIds.length === 0) return { kind: "all" };
  const tagged = new Set(taggedIds);
  const models = closeModels ?? [];
  const active = models.filter((model) => model.archived_at === null);
  const activeTagged = active.filter((model) => tagged.has(model.id));
  const archivedTagged = models.filter(
    (model) => model.archived_at !== null && tagged.has(model.id),
  );
  const excluded = active.filter((model) => !tagged.has(model.id));
  const known = new Set(models.map((model) => model.id));
  const unknownCount = taggedIds.filter((id) => !known.has(id)).length;

  if (
    archivedTagged.length === 0 &&
    unknownCount === 0 &&
    excluded.length > 0 &&
    excluded.length < activeTagged.length
  ) {
    return { kind: "all-except", names: excluded.map((model) => model.name) };
  }
  const names = [
    ...activeTagged.map((model) => model.name),
    ...archivedTagged.map((model) => `${model.name} (archived)`),
  ];
  for (let i = 0; i < unknownCount; i += 1) names.push("Unknown close model");
  return { kind: "only", names };
}

/** Chip labels of the summary ("All close models", "All except Ecommerce", or one per name). */
export function appliesToLabels(summary: AppliesToSummary) {
  if (summary.kind === "all") return ["All close models"];
  if (summary.kind === "all-except") return [`All except ${summary.names.join(", ")}`];
  return summary.names;
}

export type AppliesToMode = "all" | "only";

export type AppliesToDraft = { mode: AppliesToMode; selected: string[] };

/**
 * Starting state of the editor: "All close models" when the requirement has no
 * tags; otherwise "Only these" with its active tags checked (archived close
 * models are not offered; the database keeps their tags when a list is saved).
 */
export function appliesToDraft(
  taggedIds: readonly string[] | undefined,
  closeModels: readonly NamedCloseModel[] | undefined,
): AppliesToDraft {
  if (!taggedIds || taggedIds.length === 0) return { mode: "all", selected: [] };
  const tagged = new Set(taggedIds);
  const selected = (closeModels ?? [])
    .filter((model) => model.archived_at === null && tagged.has(model.id))
    .map((model) => model.id);
  return { mode: "only", selected };
}

/** "Only these" needs at least one close model checked. */
export function canSaveAppliesTo(draft: AppliesToDraft) {
  return draft.mode === "all" || draft.selected.length > 0;
}

/** p_close_model_ids for set_requirement_close_models: empty = applies to all. */
export function appliesToRpcIds(draft: AppliesToDraft) {
  return draft.mode === "all" ? [] : [...new Set(draft.selected)];
}

/**
 * Joins client_requirements_scoped rows with the requirement catalog (read
 * separately, so the view needs no embedded relationship) and keeps the rows
 * whose requirement is known and active, in stage order. `applies` comes from
 * the view as is.
 */
export function joinScopedRequirements(
  rows: readonly ScopedClientRequirementRow[] | undefined,
  catalog: readonly StageRequirement[] | undefined,
): ActiveClientRequirement[] {
  const byId = new Map((catalog ?? []).map((requirement) => [requirement.id, requirement]));
  const joined: ClientRequirement[] = (rows ?? []).map((row) => ({
    ...row,
    stage_requirements: byId.get(row.requirement_id) ?? null,
  }));
  return activeClientRequirements(joined);
}

/** Rows that apply to the client's close model (the checklist, counts and Today). */
export function applicableRows<T extends { applies: boolean }>(rows: readonly T[] | undefined) {
  return (rows ?? []).filter((row) => row.applies);
}

/** Rows hidden by the client's close model (read only, collapsed on the client page). */
export function hiddenRows<T extends { applies: boolean }>(rows: readonly T[] | undefined) {
  return (rows ?? []).filter((row) => !row.applies);
}

export type ScopedStageGroup = {
  stage: RequirementStage;
  /** Requirements that apply: shown, edited and counted. */
  items: ActiveClientRequirement[];
  /** Requirements that don't apply to the client's close model. */
  hidden: ActiveClientRequirement[];
};

/** One client's rows grouped by stage, applicable and hidden apart (all 7 stages). */
export function groupScopedRequirements(
  rows: readonly ActiveClientRequirement[] | undefined,
): ScopedStageGroup[] {
  const sorted = activeClientRequirements(rows);
  const items = groupByStage(applicableRows(sorted), (row) => row.stage_requirements.stage);
  const hidden = groupByStage(hiddenRows(sorted), (row) => row.stage_requirements.stage);
  return items.map((group, index) => ({
    stage: group.stage,
    items: group.items,
    hidden: hidden[index]!.items,
  }));
}

/** "Doesn't apply to Ecommerce · 4" (or "Doesn't apply without a close model · 4"). */
export function hiddenRowsLabel(closeModelName: string | null | undefined, count: number) {
  const target = closeModelName?.trim() ? closeModelName.trim() : "clients without a close model";
  return `Doesn't apply to ${target} · ${count}`;
}

/** close_model_id -> its checklist row. */
export function checklistsById(rows: readonly CloseModelChecklist[] | undefined) {
  return new Map((rows ?? []).map((row) => [row.close_model_id, row]));
}

/** Active requirements with no tags: what every close model gets anyway. */
export function allCloseModelsCount(
  requirements: readonly Pick<StageRequirement, "id" | "archived_at">[] | undefined,
  tags: readonly RequirementCloseModelTag[] | undefined,
) {
  const tagged = tagsByRequirement(tags);
  return (requirements ?? []).filter(
    (requirement) => requirement.archived_at === null && !tagged.has(requirement.id),
  ).length;
}

/**
 * Helper text under "Copy requirements from" on Add close model. `sourceCount`
 * is the source's requirement_count (close_model_checklists).
 */
export function copyRequirementsHint({
  name,
  source,
  sourceCount,
  allCount,
}: {
  name: string;
  source: { name: string } | null;
  sourceCount: number | null;
  allCount: number;
}) {
  const typed = name.trim();
  if (source) {
    const count = sourceCount === null ? "" : ` (${sourceCount})`;
    return `${typed || "The new close model"} gets every requirement that applies to ${source.name}${count}. "All close models" requirements apply to it anyway.`;
  }
  return `With "Don't copy", ${typed || "the new close model"} starts with only the ${allCount} requirement${allCount === 1 ? "" : "s"} set to All close models.`;
}

/** "1 requirement" / "24 requirements". */
export function requirementsLabel(count: number) {
  return `${count} requirement${count === 1 ? "" : "s"}`;
}
