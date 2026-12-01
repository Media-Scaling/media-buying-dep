import { useQueryClient, type QueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { supabase } from "@/integrations/supabase/client";
import { keysToInvalidate, type DataSource } from "./query-keys";

/**
 * Call after every successful write. Refreshes every screen that shows data
 * from the changed source(s): Overview, Pipeline, Clients list and page,
 * Assets grid, Ad tests and Reports all read from the roots listed in
 * INVALIDATION_MAP.
 */
export async function invalidateAfterWrite(
  queryClient: QueryClient,
  ...sources: [DataSource, ...DataSource[]]
) {
  await Promise.all(
    keysToInvalidate(sources).map((queryKey) => queryClient.invalidateQueries({ queryKey })),
  );
}

const REALTIME_TABLES: ReadonlyArray<Exclude<DataSource, "team">> = [
  "clients",
  "client_requirements",
  "stage_requirements",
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
 * stage) are batched.
 */
export function useRealtimeSync(enabled = true) {
  const queryClient = useQueryClient();

  useEffect(() => {
    if (!enabled) return;
    const pending = new Set<DataSource>();
    let timer: ReturnType<typeof setTimeout> | undefined;

    const flush = () => {
      timer = undefined;
      const sources = [...pending];
      pending.clear();
      if (sources.length > 0) void invalidateAfterWrite(queryClient, ...(sources as [DataSource]));
    };

    let channel = supabase.channel("media-buying-data-sync");
    for (const table of REALTIME_TABLES) {
      channel = channel.on("postgres_changes", { event: "*", schema: "public", table }, () => {
        pending.add(table);
        if (!timer) timer = setTimeout(flush, 250);
      });
    }
    channel.subscribe();

    return () => {
      if (timer) clearTimeout(timer);
      void supabase.removeChannel(channel);
    };
  }, [enabled, queryClient]);
}
