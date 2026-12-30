import { useQueryClient, type QueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { supabase } from "@/integrations/supabase/client";
import { keysToInvalidate, type DataSource } from "./query-keys";
import { markLocalWrite, sourcesToRefresh } from "./sync-echo";
import { whenWritesIdle } from "@/lib/write-queue";

/** When this tab last wrote each source (see sync-echo.ts). Module-level: one per tab. */
const localWrites = new Map<DataSource, number>();

/** Marks every query under the sources' cache roots stale and refetches the visible ones. */
function refreshSources(queryClient: QueryClient, sources: readonly DataSource[]) {
  return Promise.all(
    keysToInvalidate(sources).map((queryKey) => queryClient.invalidateQueries({ queryKey })),
  ).then(() => undefined);
}

/** Quiet time after the last local write before the screens refetch (C22). */
const LOCAL_REFRESH_DEBOUNCE_MS = 500;

/** Sources written by this tab and not yet refetched. */
const pendingLocal = new Set<DataSource>();
let localTimer: ReturnType<typeof setTimeout> | undefined;
let localWaiters: Array<() => void> = [];

async function flushLocal(queryClient: QueryClient) {
  localTimer = undefined;
  // Refetch only after the queued writes landed, or the refetch would bring
  // back the old values over the optimistic ones.
  await whenWritesIdle();
  if (localTimer) return; // another write came in meanwhile; its flush covers this one
  const sources = [...pendingLocal];
  const waiters = localWaiters;
  pendingLocal.clear();
  localWaiters = [];
  if (sources.length > 0) await refreshSources(queryClient, sources).catch(() => undefined);
  for (const resolve of waiters) resolve();
}

/**
 * Call after every successful write. Refreshes every screen that shows data
 * from the changed source(s): Overview, Pipeline, Clients list and page,
 * Assets grid, Ad tests and Reports all read from the roots listed in
 * INVALIDATION_MAP.
 *
 * Coalesced (C22): the affected queries are marked stale at once, but the
 * screens refetch once, LOCAL_REFRESH_DEBOUNCE_MS after the last write of a
 * burst and after every queued write has landed. Saving several things in a
 * row used to start one full refetch per save, all running against the
 * database together with the writes until statements hit the 8s timeout.
 *
 * The returned promise settles when that refetch is done. Most callers do not
 * wait for it: edits patch the cache optimistically. Await it only when the
 * next step reads the refreshed cache, e.g. a Settings list that selects the
 * entry just created.
 */
export function invalidateAfterWrite(
  queryClient: QueryClient,
  ...sources: [DataSource, ...DataSource[]]
): Promise<void> {
  markLocalWrite(localWrites, sources, Date.now());
  for (const queryKey of keysToInvalidate(sources)) {
    void queryClient.invalidateQueries({ queryKey, refetchType: "none" });
  }
  for (const source of sources) pendingLocal.add(source);
  if (localTimer) clearTimeout(localTimer);
  localTimer = setTimeout(() => void flushLocal(queryClient), LOCAL_REFRESH_DEBOUNCE_MS);
  return new Promise<void>((resolve) => localWaiters.push(resolve));
}

// "meta" is left out: its tables are not in the realtime publication, and asking for
// one that is missing can fail the whole channel.
const REALTIME_TABLES: ReadonlyArray<Exclude<DataSource, "team" | "meta">> = [
  "clients",
  "client_requirements",
  "stage_requirements",
  "stage_requirement_close_models",
  "ad_tests",
  "ad_test_runs",
  "performance_reports",
  "client_statuses",
  "client_partners",
  "niches",
  "close_models",
  "crms",
];

/**
 * Keeps every open tab fresh: listens to Supabase realtime changes on the
 * tables that feed the screens (RLS decides which rows each user receives) and
 * invalidates the same cache roots a local write would. Changes arriving
 * together (a requirement update also touches its client and may move its
 * stage) are batched. Echoes of this tab's own writes (same source within
 * ECHO_WINDOW_MS) are skipped: invalidateAfterWrite already refreshed them.
 * Changes made while the connection was down are never delivered, so when it
 * comes back every source is refreshed once.
 */
export function useRealtimeSync(enabled = true) {
  const queryClient = useQueryClient();

  useEffect(() => {
    if (!enabled) return;
    const pending = new Set<DataSource>();
    let timer: ReturnType<typeof setTimeout> | undefined;

    const flush = () => {
      timer = undefined;
      const sources = sourcesToRefresh(pending, localWrites, Date.now());
      pending.clear();
      if (sources.length > 0) void refreshSources(queryClient, sources);
    };

    let channel = supabase.channel("media-buying-data-sync");
    for (const table of REALTIME_TABLES) {
      channel = channel.on("postgres_changes", { event: "*", schema: "public", table }, () => {
        pending.add(table);
        if (!timer) timer = setTimeout(flush, 250);
      });
    }
    let connectionLost = false;
    channel.subscribe((status) => {
      if (status !== "SUBSCRIBED") connectionLost = true;
      else if (connectionLost) {
        connectionLost = false;
        void refreshSources(queryClient, REALTIME_TABLES);
      }
    });

    return () => {
      if (timer) clearTimeout(timer);
      void supabase.removeChannel(channel);
    };
  }, [enabled, queryClient]);
}
