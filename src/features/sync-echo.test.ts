import assert from "node:assert/strict";
import { ECHO_WINDOW_MS, echoSources, markLocalWrite, sourcesToRefresh } from "./sync-echo.ts";
import type { DataSource } from "./query-keys.ts";

// A write echoes its own table plus the tables its triggers touch.
// A new client gets its requirement rows from a trigger.
assert.deepEqual([...echoSources(["clients"])], ["clients", "client_requirements"]);
assert.deepEqual([...echoSources(["client_requirements"])].sort(), [
  "client_requirements",
  "clients",
]);
assert.deepEqual([...echoSources(["ad_tests", "ad_test_runs"])].sort(), [
  "ad_test_runs",
  "ad_tests",
  "clients",
]);

const log = new Map<DataSource, number>();
const t0 = 1_000_000;

// Nothing written locally: every realtime source refreshes.
assert.deepEqual(sourcesToRefresh(["clients", "niches"], log, t0), ["clients", "niches"]);

// The echo of this tab's own write (same source, inside the window) is skipped.
markLocalWrite(log, ["client_requirements"], t0);
assert.deepEqual(
  sourcesToRefresh(["client_requirements", "clients"], log, t0 + 300),
  [],
  "requirement write: its own event and the client touch are echoes",
);

// Another source changed at the same time (another user): still refreshes.
assert.deepEqual(sourcesToRefresh(["client_requirements", "performance_reports"], log, t0 + 300), [
  "performance_reports",
]);

// After the window, the same source refreshes again (another user's change).
assert.deepEqual(sourcesToRefresh(["clients"], log, t0 + ECHO_WINDOW_MS + 1), ["clients"]);
assert.deepEqual(sourcesToRefresh(["clients"], log, t0 + ECHO_WINDOW_MS), []);

// Duplicates collapse; order of first appearance is kept.
assert.deepEqual(sourcesToRefresh(["niches", "crms", "niches"], log, t0), ["niches", "crms"]);

// A later write moves the window.
markLocalWrite(log, ["clients"], t0 + 5_000);
assert.deepEqual(sourcesToRefresh(["clients"], log, t0 + 5_500), []);

console.log("sync-echo: ok");
