import type { DataSource } from "./query-keys.ts";

/**
 * Realtime echo filter (C22). After a local write, this tab already refreshes
 * the affected screens (invalidateAfterWrite). The realtime channel then
 * delivers the same change back a moment later, which used to refetch every
 * screen a second time. A source this tab wrote within ECHO_WINDOW_MS is
 * skipped; changes to any other source (other users, other tables) still
 * refresh. Pure, so tests run with `node --experimental-strip-types`.
 */
export const ECHO_WINDOW_MS = 2_000;

/**
 * Tables a write also changes through database triggers, so their realtime
 * events are echoes of the same local write:
 * - a requirement change moves clients.last_update and may advance the stage (0014);
 * - a run change touches its client (0018, 0019);
 * - creating a test for a client also starts a run (0017);
 * - a new client gets its requirement rows (0014);
 * - a catalog requirement is added to (or restored for) every client (0014).
 * Their cache roots are already covered by the source's own invalidation.
 */
export const WRITE_ECHOES: Partial<Record<DataSource, readonly DataSource[]>> = {
  clients: ["client_requirements"],
  client_requirements: ["clients"],
  ad_test_runs: ["clients"],
  ad_tests: ["ad_test_runs", "clients"],
  stage_requirements: ["client_requirements"],
};

/** Every source whose realtime event a local write to `sources` produces. */
export function echoSources(sources: Iterable<DataSource>) {
  const out = new Set<DataSource>();
  for (const source of sources) {
    out.add(source);
    for (const echo of WRITE_ECHOES[source] ?? []) out.add(echo);
  }
  return out;
}

/** Records a local write to `sources` (and the tables its triggers touch) at `now`. */
export function markLocalWrite(
  log: Map<DataSource, number>,
  sources: Iterable<DataSource>,
  now: number,
) {
  for (const source of echoSources(sources)) log.set(source, now);
}

/** The realtime sources that still need a refresh: those this tab did not just write. */
export function sourcesToRefresh(
  sources: Iterable<DataSource>,
  log: ReadonlyMap<DataSource, number>,
  now: number,
  windowMs = ECHO_WINDOW_MS,
) {
  return [...new Set(sources)].filter((source) => {
    const last = log.get(source);
    return last === undefined || now - last > windowMs;
  });
}
