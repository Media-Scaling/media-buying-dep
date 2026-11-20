import assert from "node:assert/strict";
import { teamAccessState } from "./team-access.ts";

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
