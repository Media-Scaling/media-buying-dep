import type { QueryClient, QueryKey } from "@tanstack/react-query";

/** One optimistic change: every cached query under `queryKey` goes through `update`. */
export type CachePatch = {
  queryKey: QueryKey;
  /** Returns the patched data, or the same reference when nothing changes. */
  update: (data: unknown) => unknown;
};

/**
 * Applies optimistic patches to the cache (C22) and returns the rollback.
 * In-flight fetches of the patched queries are cancelled first so an older
 * response can't overwrite the new value. The caller still invalidates after
 * the write; the refetch replaces the patched rows with the database's.
 * Rolling back restores the snapshots and refetches those queries (a cancelled
 * first load would otherwise stay empty).
 */
export async function applyOptimistic(
  queryClient: QueryClient,
  patches: readonly CachePatch[],
): Promise<() => void> {
  await Promise.all(patches.map(({ queryKey }) => queryClient.cancelQueries({ queryKey })));

  const snapshots: Array<[QueryKey, unknown]> = [];
  for (const { queryKey, update } of patches) {
    for (const [key, data] of queryClient.getQueriesData({ queryKey })) {
      if (data === undefined) continue;
      const next = update(data);
      if (next === data) continue;
      snapshots.push([key, data]);
      queryClient.setQueryData(key, next);
    }
  }

  return () => {
    for (const [key, data] of snapshots) queryClient.setQueryData(key, data);
    for (const { queryKey } of patches) void queryClient.invalidateQueries({ queryKey });
  };
}
