import assert from "node:assert/strict";
import { buildChecklistDraftReview } from "./checklist-draft-review.ts";
import type { ChecklistTemplateItem, ChecklistTemplatePhase } from "./checklist-template-queries";

const basePhase = {
  created_at: "2026-01-01",
  updated_at: "2026-01-01",
  is_active: true,
  template_version_id: "published",
} satisfies Partial<ChecklistTemplatePhase>;

const publishedPhases = [
  { ...basePhase, id: "p1", phase_key: "access", phase_name: "Access", phase_order: 1 },
  { ...basePhase, id: "p2", phase_key: "launch", phase_name: "Launch", phase_order: 2 },
] as ChecklistTemplatePhase[];

const draftPhases = [
  {
    ...basePhase,
    id: "d1",
    template_version_id: "draft",
    phase_key: "access",
    phase_name: "Secure access",
    phase_order: 1,
  },
  {
    ...basePhase,
    id: "d3",
    template_version_id: "draft",
    phase_key: "qa",
    phase_name: "QA",
    phase_order: 2,
  },
] as ChecklistTemplatePhase[];

const baseItem = {
  updated_at: "2026-01-01",
  is_active: true,
  is_required: true,
  phase_name: "Access",
  phase_number: 1,
  operational_stage_key: "pending_access",
} satisfies Partial<ChecklistTemplateItem>;

const publishedItems = [
  {
    ...baseItem,
    id: "i1",
    template_version_id: "published",
    phase_id: "p1",
    item_key: "grant-access",
    item_order: 1,
    item_text: "Grant access",
  },
  {
    ...baseItem,
    id: "i2",
    template_version_id: "published",
    phase_id: "p2",
    item_key: "launch-ads",
    item_order: 2,
    item_text: "Launch ads",
  },
] as ChecklistTemplateItem[];

const draftItems = [
  {
    ...baseItem,
    id: "di1",
    template_version_id: "draft",
    phase_id: "d1",
    item_key: "grant-access",
    item_order: 1,
    item_text: "Secure all access",
  },
  {
    ...baseItem,
    id: "di3",
    template_version_id: "draft",
    phase_id: "d3",
    item_key: "qa-page",
    item_order: 2,
    item_text: "QA the page",
  },
] as ChecklistTemplateItem[];

assert.deepEqual(
  buildChecklistDraftReview(publishedPhases, publishedItems, draftPhases, draftItems),
  {
    phasesAdded: 1,
    phasesRemoved: 1,
    phasesChanged: 1,
    itemsAdded: 1,
    itemsRemoved: 1,
    itemsChanged: 1,
    itemsRetained: 1,
  },
);

console.log("checklist draft review tests passed");
