import { strict as assert } from "node:assert";
import {
  clientsLosingWork,
  clientsLosingWorkText,
  hasWork,
  requirementsLost,
  requirementsLostText,
  takeStageMoves,
  type PendingMoves,
} from "./requirement-safeguards.ts";
import type { ActiveClientRequirement } from "./requirements.ts";

const TS = "2026-12-28T00:00:00.000Z";

function row(
  clientId: string,
  requirementId: string,
  patch: Partial<ActiveClientRequirement> = {},
): ActiveClientRequirement {
  return {
    id: `${clientId}:${requirementId}`,
    client_id: clientId,
    requirement_id: requirementId,
    status: "Not started",
    link: null,
    notes: null,
    status_changed_at: null,
    created_at: TS,
    updated_at: TS,
    applies: true,
    stage_requirements: {
      id: requirementId,
      stage: "Build",
      name: requirementId,
      sort_order: 10,
      archived_at: null,
      legacy_asset: null,
      created_at: TS,
      updated_at: TS,
    },
    ...patch,
  };
}

function client(id: string, model: string | null, patch = {}) {
  return {
    client_id: id,
    name: id,
    business: null as string | null,
    close_model_id: model,
    is_paused: false,
    in_pipeline: true,
    ...patch,
  };
}

assert.equal(hasWork(row("a", "deck")), false);
assert.equal(hasWork(row("a", "deck", { notes: "  " })), false);
assert.equal(hasWork(row("a", "deck", { status: "Sent" })), true);
assert.equal(hasWork(row("a", "deck", { link: "https://x.co" })), true);

const closeModels = [
  { id: "app", archived_at: null },
  { id: "book", archived_at: null },
  { id: "old", archived_at: TS },
];
const base = {
  requirementId: "deck",
  closeModels,
  tagged: undefined as string[] | undefined,
  clients: [
    client("app1", "app"),
    client("book1", "book", { business: "Zed Co" }),
    client("book2", "book", { is_paused: true }),
    client("book3", "book"),
    client("gone", "book", { in_pipeline: false }),
    client("legacy", null),
    client("old1", "old"),
  ],
  rows: [
    row("app1", "deck", { status: "Sent" }),
    row("book1", "deck", { status: "Sent" }),
    row("book1", "pages", { status: "Approved" }),
    row("book2", "deck", { status: "In progress" }),
    row("book3", "deck"),
    row("gone", "deck", { status: "Approved" }),
    row("legacy", "deck", { link: "https://x.co" }),
    row("old1", "deck", { status: "Approved" }),
  ],
};
const only = (...selected: string[]) => ({ mode: "only" as const, selected });
assert.deepEqual(clientsLosingWork({ ...base, draft: { mode: "all", selected: [] } }), []);
assert.deepEqual(
  clientsLosingWork({ ...base, draft: only("app") }),
  ["book2 (In progress, paused)", "legacy (link or note)", "old1 (Approved)", "Zed Co (Sent)"],
  "untagged before: every client outside the list, archived models included",
);
assert.deepEqual(
  clientsLosingWork({ ...base, tagged: ["app", "book", "old"], draft: only("app", "book") }),
  ["legacy (link or note)"],
  "the tag of an archived close model is kept on save",
);
assert.deepEqual(
  clientsLosingWork({
    ...base,
    rows: [row("book1", "deck", { status: "Sent", applies: false })],
    draft: only("app"),
  }),
  [],
  "already hidden: nothing is lost now",
);
assert.equal(
  clientsLosingWorkText(["A (Sent)"]),
  "1 client already has work on this and will stop seeing it: A (Sent).",
);
assert.equal(
  clientsLosingWorkText(["A", "B", "C", "D", "E", "F", "G"]),
  "7 clients already have work on this and will stop seeing it: A, B, C, D, E and 2 more.",
);

// Close model change of one client.
const before = [
  row("c", "deck", { status: "Sent" }),
  row("c", "emails"),
  row("c", "pixel", { status: "Approved" }),
  row("c", "feed", { status: "Sent", applies: false }),
];
const after = before.map((item) => ({ ...item, applies: item.requirement_id === "pixel" }));
assert.deepEqual(requirementsLost(before, after), ["deck (Sent)"]);
assert.deepEqual(requirementsLost(before, before), []);
assert.match(requirementsLostText(["deck (Sent)"]), /^deck \(Sent\)\. The statuses are kept/);

// Stage moves after an approval.
const pending: PendingMoves = new Map([
  ["a", { phase: "Build", until: 100 }],
  ["b", { phase: "Build", until: 100 }],
  ["late", { phase: "Build", until: 10 }],
]);
const now = (id: string, phase: string) => ({ client_id: id, name: id, business: null, phase });
const clients = [
  now("a", "Approval"),
  now("b", "Build"),
  now("late", "Approval"),
  now("x", "Scale"),
];
assert.deepEqual(takeStageMoves(pending, clients, 50), [{ client: "a", phase: "Approval" }]);
assert.deepEqual([...pending.keys()], ["b"], "moved and expired are settled, b still waits");
assert.deepEqual(takeStageMoves(pending, clients, 50), [], "told only once");

console.log("requirement safeguards checks passed");
