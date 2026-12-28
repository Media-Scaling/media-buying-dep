import { strict as assert } from "node:assert";
import {
  REQUIREMENT_STAGES,
  activeClientRequirements,
  activeRequirements,
  approvedCount,
  groupClientRequirements,
  groupRequirementsByStage,
  indexClientRequirements,
  isRequirementStage,
  linkHref,
  nextStage,
  type ClientRequirement,
  type RequirementStatus,
  type StageRequirement,
} from "./requirements.ts";

const TS = "2026-11-30T00:00:00.000Z";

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

function clientRow(
  clientId: string,
  req: StageRequirement | null,
  status: RequirementStatus,
): ClientRequirement {
  return {
    id: `${clientId}:${req?.id ?? "missing"}`,
    client_id: clientId,
    requirement_id: req?.id ?? "missing",
    status,
    link: null,
    notes: null,
    status_changed_at: null,
    created_at: TS,
    updated_at: TS,
    applies: true,
    stage_requirements: req,
  };
}

// Stages: the 7 delivery stages, never Paused.
assert.deepEqual(REQUIREMENT_STAGES, [
  "Onboarding",
  "Build",
  "Approval",
  "Editing",
  "Go live",
  "Optimize",
  "Scale",
]);
assert.equal(isRequirementStage("Paused"), false);
assert.equal(isRequirementStage("Build"), true);
assert.equal(isRequirementStage(null), false);
assert.equal(nextStage("Build"), "Approval");
assert.equal(nextStage("Scale"), null);

// Catalog: archived left out, stage order first, then sort_order, then name.
const emails = requirement("r-emails", "Build", "Emails", 40);
const deck = requirement("r-deck", "Build", "Intro deck", 10);
const adAccount = requirement("r-acct", "Onboarding", "Ad account", 10);
const iclosed = requirement("r-iclosed", "Onboarding", "iClosed", 20);
const creatives = requirement("r-ads", "Editing", "Ad creatives", 30);
const old = requirement("r-old", "Build", "Old thing", 5, true);
const catalog = [emails, creatives, old, iclosed, deck, adAccount];

assert.deepEqual(
  activeRequirements(catalog).map((item) => item.id),
  ["r-acct", "r-iclosed", "r-deck", "r-emails", "r-ads"],
);

// Grouping: every stage by default, in stage order; skipEmpty keeps only filled stages.
const all = groupRequirementsByStage(catalog);
assert.deepEqual(
  all.map((group) => [group.stage, group.items.map((item) => item.name)]),
  [
    ["Onboarding", ["Ad account", "iClosed"]],
    ["Build", ["Intro deck", "Emails"]],
    ["Approval", []],
    ["Editing", ["Ad creatives"]],
    ["Go live", []],
    ["Optimize", []],
    ["Scale", []],
  ],
);
assert.deepEqual(
  groupRequirementsByStage(catalog, { skipEmpty: true }).map((group) => group.stage),
  ["Onboarding", "Build", "Editing"],
);
assert.equal(groupRequirementsByStage(undefined).length, 7);

// Client rows: archived or missing requirements are dropped, the rest sorted.
const rows = [
  clientRow("c1", emails, "Approved"),
  clientRow("c1", old, "Approved"),
  clientRow("c1", deck, "Sent"),
  clientRow("c1", null, "Approved"),
  clientRow("c1", adAccount, "Approved"),
  clientRow("c2", deck, "Not started"),
];
assert.deepEqual(
  activeClientRequirements(rows).map((row) => row.id),
  ["c1:r-acct", "c1:r-deck", "c2:r-deck", "c1:r-emails"],
);

const c1Groups = groupClientRequirements(rows.filter((row) => row.client_id === "c1"));
const build = c1Groups.find((group) => group.stage === "Build");
assert.deepEqual(
  build?.items.map((row) => row.stage_requirements.name),
  ["Intro deck", "Emails"],
);
assert.equal(approvedCount(build?.items ?? []), 1);

// Grid index: client -> requirement -> row, active only.
const index = indexClientRequirements(rows);
assert.equal(index.get("c1")?.size, 3);
assert.equal(index.get("c1")?.get("r-emails")?.status, "Approved");
assert.equal(index.get("c1")?.has("r-old"), false);
assert.equal(index.get("c2")?.get("r-deck")?.status, "Not started");

// Links: bare domains become https, anything else is not a link.
assert.equal(linkHref("drive.google.com/file/1"), "https://drive.google.com/file/1");
assert.equal(linkHref("https://x.com/a"), "https://x.com/a");
assert.equal(linkHref("waiting on client"), null);
assert.equal(linkHref("  "), null);

console.log("stage requirement model checks passed");
