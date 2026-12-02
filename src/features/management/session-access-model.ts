/**
 * Stale-while-revalidate rule of the route guards (C22), kept pure so tests
 * run with `node --experimental-strip-types`. See session-access.ts.
 */

/** What the guard knows about the cached check for the signed-in user. */
export type SessionCacheState = {
  hasData: boolean;
  /** When the cached check was made (ms epoch); 0 when never. */
  dataUpdatedAt: number;
  /** Marked stale by an invalidation. */
  isInvalidated: boolean;
};

/**
 * - "await": nothing cached for this user, so the guard waits for the check.
 * - "cached": a recent check exists; use it, no network.
 * - "cached-and-refresh": use the cached check now and refresh it in the
 *   background, so navigation never waits on the server once signed in.
 */
export type SessionCacheDecision = "await" | "cached" | "cached-and-refresh";

export function sessionCacheDecision(
  state: SessionCacheState | undefined,
  now: number,
  staleMs: number,
): SessionCacheDecision {
  if (!state?.hasData) return "await";
  if (state.isInvalidated || now - state.dataUpdatedAt >= staleMs) return "cached-and-refresh";
  return "cached";
}
