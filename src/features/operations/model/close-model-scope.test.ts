import { strict as assert } from "node:assert";
import {
  CLOSE_MODEL_REQUIRED_MESSAGE,
  allCloseModelsCount,
  appliesToDraft,
  appliesToLabels,
  appliesToRpcIds,
  appliesToSummary,
  applicableRows,
  canSaveAppliesTo,
  checklistsById,
  copyRequirementsHint,
  groupScopedRequirements,
  hiddenRows,
  hiddenRowsLabel,
  joinScopedRequirements,
  missingFieldsMessage,
  requirementsLabel,
  tagsByRequirement,
  type RequirementCloseModelTag,
  type ScopedClientRequirementRow,
} from "./close-model-scope.ts";
import type { StageRequirement } from "./requirements.ts";

const TS = "2026-12-28T00:00:00.000Z";

const models = [
  { id: "app", name: "Application", archived_at: null },
  { id: "web", name: "Webinar", archived_at: null },
  { id: "vsl", name: "VSL", archived_at: null },
  { id: "ecom", name: "Ecommerce", archived_at: null },
  { id: "old", name: "Two Calls", archived_at: TS },
];

function tag(requirementId: string, closeModelId: string): RequirementCloseModelTag {
  return { requirement_id: requirementId, close_model_id: closeModelId, created_at: TS };
}

function requirement(
  id: string,
  stage: StageRequirement["stage"],
  name: string,
  sortOrder: number,
  archived = false,
): StageRequirement {
  return {
    id,
    stage,
    name,
    sort_order: sortOrder,
    archived_at: archived ? TS : null,
    legacy_asset: null,
    created_at: TS,
    updated_at: TS,
  };
}

function scopedRow(
  clientId: string,
  requirementId: string,
  applies: boolean,
  status: ScopedClientRequirementRow["status"] = "Not started",
): ScopedClientRequirementRow {
  return {
    id: `${clientId}:${requirementId}`,
    client_id: clientId,
    requirement_id: requirementId,
    status,
    link: null,
    notes: null,
    status_changed_at: null,
    created_at: TS,
    updated_at: TS,
    applies,
  };
}

// Tags group by requirement; no entry means "all close models".
const tags = tagsByRequirement([tag("r1", "app"), tag("r1", "web"), tag("r2", "ecom")]);
assert.deepEqual(tags.get("r1"), ["app", "web"]);
assert.deepEqual(tags.get("r2"), ["ecom"]);
assert.equal(tags.has("r3"), false);
assert.equal(tagsByRequirement(undefined).size, 0);

// Applies to: all, only these, all except.
assert.deepEqual(appliesToSummary(undefined, models), { kind: "all" });
assert.deepEqual(appliesToSummary([], models), { kind: "all" });
assert.deepEqual(appliesToSummary(["ecom"], models), { kind: "only", names: ["Ecommerce"] });
assert.deepEqual(
  appliesToSummary(["vsl", "app"], models),
  { kind: "only", names: ["Application", "VSL"] },
  "names follow the close model list order",
);
assert.deepEqual(appliesToSummary(["app", "web", "vsl"], models), {
  kind: "all-except",
  names: ["Ecommerce"],
});
assert.deepEqual(
  appliesToSummary(["app", "web"], models),
  { kind: "only", names: ["Application", "Webinar"] },
  "the short form only when it is shorter",
);
assert.deepEqual(
  appliesToSummary(["app", "web", "vsl", "ecom"], models),
  { kind: "only", names: ["Application", "Webinar", "VSL", "Ecommerce"] },
  "tagged with every close model is not the same as no tags",
);
assert.deepEqual(
  appliesToSummary(["app", "web", "vsl", "old"], models),
  { kind: "only", names: ["Application", "Webinar", "VSL", "Two Calls (archived)"] },
  "archived tags are listed and never use the short form",
);
assert.deepEqual(appliesToSummary(["gone"], models), {
  kind: "only",
  names: ["Unknown close model"],
});
assert.deepEqual(appliesToLabels({ kind: "all" }), ["All close models"]);
assert.deepEqual(appliesToLabels({ kind: "all-except", names: ["Ecommerce"] }), [
  "All except Ecommerce",
]);
assert.deepEqual(appliesToLabels({ kind: "only", names: ["VSL", "Webinar"] }), ["VSL", "Webinar"]);

// Editor: starting state, save rule, RPC ids.
assert.deepEqual(appliesToDraft(undefined, models), { mode: "all", selected: [] });
assert.deepEqual(
  appliesToDraft(["web", "old", "app"], models),
  { mode: "only", selected: ["app", "web"] },
  "archived close models are not offered",
);
assert.equal(canSaveAppliesTo({ mode: "all", selected: [] }), true);
assert.equal(canSaveAppliesTo({ mode: "only", selected: [] }), false, "only these needs one");
assert.equal(canSaveAppliesTo({ mode: "only", selected: ["app"] }), true);
assert.deepEqual(appliesToRpcIds({ mode: "all", selected: ["app"] }), [], "all = empty array");
assert.deepEqual(appliesToRpcIds({ mode: "only", selected: ["app", "web", "app"] }), [
  "app",
  "web",
]);

// Join: catalog entry attached, archived and unknown requirements dropped, stage order kept,
// `applies` taken from the view as is.
const catalog = [
  requirement("b1", "Build", "Landing Page", 20),
  requirement("b0", "Build", "Competitor Research", 10),
  requirement("o1", "Onboarding", "Kickoff", 10),
  requirement("x1", "Build", "Old thing", 30, true),
  requirement("b2", "Build", "Intro Deck", 15),
];
const joined = joinScopedRequirements(
  [
    scopedRow("c1", "b1", true, "Approved"),
    scopedRow("c1", "x1", true),
    scopedRow("c1", "b0", true),
    scopedRow("c1", "o1", true, "Approved"),
    scopedRow("c1", "b2", false, "Sent"),
    scopedRow("c1", "missing", true),
  ],
  catalog,
);
assert.deepEqual(
  joined.map((row) => [row.stage_requirements.name, row.applies]),
  [
    ["Kickoff", true],
    ["Competitor Research", true],
    ["Intro Deck", false],
    ["Landing Page", true],
  ],
);
assert.deepEqual(joinScopedRequirements(undefined, catalog), []);
assert.equal(applicableRows(joined).length, 3);
assert.deepEqual(
  hiddenRows(joined).map((row) => row.status),
  ["Sent"],
  "a hidden row keeps its status (history)",
);

// Client page groups: applicable and hidden apart, all 7 stages.
const groups = groupScopedRequirements(joined);
assert.equal(groups.length, 7);
const build = groups.find((group) => group.stage === "Build")!;
assert.deepEqual(
  build.items.map((row) => row.stage_requirements.name),
  ["Competitor Research", "Landing Page"],
);
assert.deepEqual(
  build.hidden.map((row) => row.stage_requirements.name),
  ["Intro Deck"],
);
assert.equal(groups.find((group) => group.stage === "Scale")!.items.length, 0);
assert.equal(hiddenRowsLabel("Ecommerce", 4), "Doesn't apply to Ecommerce · 4");
assert.equal(hiddenRowsLabel(null, 2), "Doesn't apply to clients without a close model · 2");

// Checklists and the Add close model hint.
const checklists = checklistsById([
  { close_model_id: "app", requirement_count: 24, client_count: 7 },
]);
assert.equal(checklists.get("app")?.requirement_count, 24);
assert.equal(checklists.has("web"), false);
assert.equal(
  allCloseModelsCount(catalog, [tag("b2", "app")]),
  3,
  "active requirements without tags (archived x1 and tagged b2 left out)",
);
assert.equal(
  copyRequirementsHint({
    name: "Quiz funnel",
    source: { name: "Application" },
    sourceCount: 24,
    allCount: 21,
  }),
  'Quiz funnel gets every requirement that applies to Application (24). "All close models" requirements apply to it anyway.',
);
assert.equal(
  copyRequirementsHint({ name: " Quiz funnel ", source: null, sourceCount: null, allCount: 21 }),
  'With "Don\'t copy", Quiz funnel starts with only the 21 requirements set to All close models.',
);
assert.equal(
  copyRequirementsHint({ name: "", source: null, sourceCount: null, allCount: 1 }),
  'With "Don\'t copy", the new close model starts with only the 1 requirement set to All close models.',
);
assert.equal(requirementsLabel(1), "1 requirement");
assert.equal(requirementsLabel(24), "24 requirements");

// New client: a missing close model gets its own sentence.
assert.equal(missingFieldsMessage([], true), CLOSE_MODEL_REQUIRED_MESSAGE);
assert.equal(missingFieldsMessage(["Name"], false), "Fill in Name.");
assert.equal(
  missingFieldsMessage(["Name", "Company"], true),
  `Fill in Name, Company. ${CLOSE_MODEL_REQUIRED_MESSAGE}`,
);
assert.equal(missingFieldsMessage([], false), "");

console.log("close model scope checks passed");
