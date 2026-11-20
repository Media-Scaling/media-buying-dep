import type { ChecklistTemplateItem, ChecklistTemplatePhase } from "./checklist-template-queries";

export type ChecklistDraftReview = {
  phasesAdded: number;
  phasesRemoved: number;
  phasesChanged: number;
  itemsAdded: number;
  itemsRemoved: number;
  itemsChanged: number;
  itemsRetained: number;
};

export function buildChecklistDraftReview(
  publishedPhases: ChecklistTemplatePhase[],
  publishedItems: ChecklistTemplateItem[],
  draftPhases: ChecklistTemplatePhase[],
  draftItems: ChecklistTemplateItem[],
): ChecklistDraftReview {
  const publishedActivePhases = publishedPhases.filter((phase) => phase.is_active);
  const draftActivePhases = draftPhases.filter((phase) => phase.is_active);
  const publishedPhaseByKey = new Map(
    publishedActivePhases.map((phase) => [phase.phase_key, phase]),
  );
  const draftPhaseByKey = new Map(draftActivePhases.map((phase) => [phase.phase_key, phase]));
  const publishedPhaseKeyById = new Map(
    publishedActivePhases.map((phase) => [phase.id, phase.phase_key]),
  );
  const draftPhaseKeyById = new Map(draftActivePhases.map((phase) => [phase.id, phase.phase_key]));

  const publishedActiveItems = publishedItems.filter((item) =>
    publishedPhaseKeyById.has(item.phase_id),
  );
  const draftActiveItems = draftItems.filter(
    (item) => item.is_active && draftPhaseKeyById.has(item.phase_id),
  );
  const publishedItemByKey = new Map(
    publishedActiveItems.filter((item) => item.is_active).map((item) => [item.item_key, item]),
  );
  const draftItemByKey = new Map(draftActiveItems.map((item) => [item.item_key, item]));

  let phasesChanged = 0;
  for (const [phaseKey, draftPhase] of draftPhaseByKey) {
    const publishedPhase = publishedPhaseByKey.get(phaseKey);
    if (
      publishedPhase &&
      (publishedPhase.phase_name !== draftPhase.phase_name ||
        publishedPhase.phase_order !== draftPhase.phase_order)
    ) {
      phasesChanged += 1;
    }
  }

  let itemsChanged = 0;
  for (const [itemKey, draftItem] of draftItemByKey) {
    const publishedItem = publishedItemByKey.get(itemKey);
    if (!publishedItem) continue;

    const publishedPhaseKey = publishedPhaseKeyById.get(publishedItem.phase_id);
    const draftPhaseKey = draftPhaseKeyById.get(draftItem.phase_id);
    if (
      publishedItem.item_text !== draftItem.item_text ||
      publishedItem.item_order !== draftItem.item_order ||
      publishedItem.operational_stage_key !== draftItem.operational_stage_key ||
      publishedPhaseKey !== draftPhaseKey
    ) {
      itemsChanged += 1;
    }
  }

  const itemsRetained = [...draftItemByKey.keys()].filter((key) =>
    publishedItemByKey.has(key),
  ).length;

  return {
    phasesAdded: [...draftPhaseByKey.keys()].filter((key) => !publishedPhaseByKey.has(key)).length,
    phasesRemoved: [...publishedPhaseByKey.keys()].filter((key) => !draftPhaseByKey.has(key))
      .length,
    phasesChanged,
    itemsAdded: [...draftItemByKey.keys()].filter((key) => !publishedItemByKey.has(key)).length,
    itemsRemoved: [...publishedItemByKey.keys()].filter((key) => !draftItemByKey.has(key)).length,
    itemsChanged,
    itemsRetained,
  };
}
