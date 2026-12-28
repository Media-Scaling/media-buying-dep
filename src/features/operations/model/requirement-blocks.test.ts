import { strict as assert } from "node:assert";
import { closeModelFilterOptions, requirementBlocks, rowProgress } from "./requirement-blocks.ts";
import type {
  ActiveClientRequirement,
  RequirementStatus,
  StageGroup,
  StageRequirement,
} from "./requirements.ts";

const TS = "2026-12-28T00:00:00.000Z";

function requirement(id: string, stage: StageRequirement["stage"]): StageRequirement {
  return {
    id,
    stage,
    name: id,
    sort_order: 10,
    archived_at: null,
    legacy_asset: null,
    created_at: TS,
    updated_at: TS,
  };
}

const form = requirement("form", "Onboarding");
const vsl = requirement("vsl", "Build");
const feed = requirement("feed", "Build");
const pixel = requirement("pixel", "Build");
const groups: StageGroup<StageRequirement>[] = [
  { stage: "Onboarding", items: [form] },
  { stage: "Build", items: [vsl, feed, pixel] },
];

/** Cells: [requirement, status, applies]. */
function row(
  id: string,
  model: [string, string] | null,
  cells: Array<[StageRequirement, RequirementStatus, boolean]> | null,
) {
  return {
    client: {
      client_id: id,
      close_model_id: model?.[0] ?? null,
      close_model_name: model?.[1] ?? null,
    },
    requirements:
      cells &&
      new Map(
        cells.map(([item, status, applies]): [string, ActiveClientRequirement] => [
          item.id,
          {
            id: `${id}:${item.id}`,
            client_id: id,
            requirement_id: item.id,
            status,
            link: null,
            notes: null,
            status_changed_at: null,
            created_at: TS,
            updated_at: TS,
            applies,
            stage_requirements: item,
          },
        ]),
      ),
  };
}

const app: [string, string] = ["app", "Application"];
const ecom: [string, string] = ["ecom", "Ecommerce"];
const rows = [
  row("legacy", null, [
    [form, "Sent", true],
    [vsl, "Not approved", false],
    [feed, "Not started", false],
    [pixel, "Not started", true],
  ]),
  row("shop", ecom, [
    [form, "Approved", true],
    [vsl, "Not approved", false],
    [feed, "Sent", true],
    [pixel, "Not approved", true],
  ]),
  row("coach", app, [
    [form, "Approved", true],
    [vsl, "Sent", true],
    [feed, "Not approved", false],
    [pixel, "In progress", true],
  ]),
  row("new", app, null),
];
const closeModels = [{ id: "app" }, { id: "webinar" }, { id: "ecom" }];
const columns = (block: { groups: StageGroup<StageRequirement>[] }) =>
  block.groups.map((group) => `${group.stage}: ${group.items.map((item) => item.id).join(",")}`);

const blocks = requirementBlocks(rows, groups, closeModels);
assert.deepEqual(
  blocks.map((block) => [block.name, block.rows.map((item) => item.client.client_id)]),
  [
    ["Application", ["coach", "new"]],
    ["Ecommerce", ["shop"]],
    ["No close model", ["legacy"]],
  ],
  "list order, no block without clients, no close model last",
);
assert.deepEqual(columns(blocks[0]!), ["Onboarding: form", "Build: vsl,pixel"]);
assert.deepEqual(columns(blocks[1]!), ["Onboarding: form", "Build: feed,pixel"]);
assert.deepEqual(columns(blocks[2]!), ["Onboarding: form", "Build: pixel"]);
assert.deepEqual(
  blocks.map((block) => [block.requirementCount, block.notApproved, block.waiting]),
  [
    [3, 0, 1],
    [3, 1, 1],
    [2, 0, 1],
  ],
  "statuses of requirements that don't apply are never counted",
);

// Stage limits the columns and the block counts, never the clients.
const build = requirementBlocks(rows, groups, closeModels, "Build");
assert.deepEqual(
  build.map((block) => [block.rows.length, columns(block), block.waiting]),
  [
    [2, ["Build: vsl,pixel"], 1],
    [1, ["Build: feed,pixel"], 1],
    [1, ["Build: pixel"], 0],
  ],
);
assert.deepEqual(columns(requirementBlocks(rows, groups, closeModels, "Scale")[0]!), []);

// Close models missing from the list (still loading) stay before "No close model".
assert.deepEqual(
  requirementBlocks(rows, groups, undefined).map((block) => block.name),
  ["Application", "Ecommerce", "No close model"],
);
assert.deepEqual(
  closeModelFilterOptions(
    rows.map((item) => item.client),
    closeModels,
  ),
  [
    { value: "app", label: "Application" },
    { value: "ecom", label: "Ecommerce" },
    { value: "none", label: "No close model" },
  ],
);

// Progress: only requirements that apply, in the chosen stage.
const shop = rows[1]!;
assert.deepEqual(rowProgress(shop), { total: 3, approved: 1, waiting: 1, notApproved: 1 });
assert.deepEqual(rowProgress(shop, "Build"), {
  total: 2,
  approved: 0,
  waiting: 1,
  notApproved: 1,
});
assert.deepEqual(rowProgress(shop, "Onboarding"), {
  total: 1,
  approved: 1,
  waiting: 0,
  notApproved: 0,
});
assert.equal(rowProgress(rows[3]!).total, 0, "rows still being created");

console.log("requirement blocks checks passed");
