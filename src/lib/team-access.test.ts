import assert from "node:assert/strict";
import { collectAuthUsers, teamAccessState } from "./team-access.ts";

assert.equal(
  teamAccessState({
    isActive: true,
    authUserExists: true,
    confirmedAt: null,
    invitedAt: "2026-09-17",
  }),
  "pending",
);
assert.equal(
  teamAccessState({ isActive: true, authUserExists: true, confirmedAt: "2026-09-17" }),
  "active",
);
assert.equal(
  teamAccessState({ isActive: false, authUserExists: true, confirmedAt: "2026-09-17" }),
  "deactivated",
);
assert.equal(
  teamAccessState({ isActive: true, authUserExists: false, confirmedAt: null }),
  "unavailable",
);

console.log("team access tests passed");

// collectAuthUsers: pages until a short page, keyed by id; a failed page throws.
{
  const calls: number[] = [];
  const all = Array.from({ length: 5 }, (_, i) => ({ id: `u${i}` }));
  const users = await collectAuthUsers(async (page, perPage) => {
    calls.push(page);
    return all.slice((page - 1) * perPage, page * perPage);
  }, 2);
  assert.deepEqual(calls, [1, 2, 3]);
  assert.deepEqual([...users.keys()], ["u0", "u1", "u2", "u3", "u4"]);

  const exact = await collectAuthUsers(
    async (page) => (page === 1 ? [{ id: "a" }, { id: "b" }] : []),
    2,
  );
  assert.equal(exact.size, 2);

  await assert.rejects(
    collectAuthUsers(async () => {
      throw new Error("auth down");
    }),
    /auth down/,
  );
  await assert.rejects(
    collectAuthUsers(async () => [{ id: "x" }], 1, 3),
    /More than 3 auth users/,
  );
}
