import assert from "node:assert/strict";
import { sessionCacheDecision } from "./session-access-model.ts";

const STALE = 60_000;
const now = 10_000_000;

// Nothing cached (cold load, other user, or a failed check removed it): wait.
assert.equal(sessionCacheDecision(undefined, now, STALE), "await");
assert.equal(
  sessionCacheDecision({ hasData: false, dataUpdatedAt: 0, isInvalidated: false }, now, STALE),
  "await",
);

// Recent check: use it, no network.
assert.equal(
  sessionCacheDecision(
    { hasData: true, dataUpdatedAt: now - 5_000, isInvalidated: false },
    now,
    STALE,
  ),
  "cached",
);

// Old or invalidated check: use it now, refresh in the background.
assert.equal(
  sessionCacheDecision(
    { hasData: true, dataUpdatedAt: now - STALE, isInvalidated: false },
    now,
    STALE,
  ),
  "cached-and-refresh",
);
assert.equal(
  sessionCacheDecision(
    { hasData: true, dataUpdatedAt: now - 1_000, isInvalidated: true },
    now,
    STALE,
  ),
  "cached-and-refresh",
);

console.log("session-access: ok");
