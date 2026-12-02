import assert from "node:assert/strict";
import { patchById, removeById } from "./cache-patch.ts";

type Row = { id: string; status: string; link: string | null };
const rows: Row[] = [
  { id: "a", status: "Not started", link: null },
  { id: "b", status: "Sent", link: "https://x" },
];

const patched = patchById(rows, "b", { status: "Approved" });
assert.notEqual(patched, rows, "a change returns a new array");
assert.deepEqual(patched[1], { id: "b", status: "Approved", link: "https://x" });
assert.equal(patched[0], rows[0], "other rows keep their identity");
assert.equal(rows[1]?.status, "Sent", "the input is not mutated");

// Undefined fields are ignored; null clears.
assert.deepEqual(
  patchById(rows, "b", { status: undefined, link: null } as unknown as Partial<Row>)[1],
  {
    id: "b",
    status: "Sent",
    link: null,
  },
);

// No match: the same array (the cache write is skipped).
assert.equal(patchById(rows, "zzz", { status: "Approved" }), rows);

assert.deepEqual(
  removeById(rows, "a").map((row) => row.id),
  ["b"],
);
assert.equal(removeById(rows, "zzz"), rows);

console.log("cache-patch: ok");
