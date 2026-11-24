import { supabase } from "@/integrations/supabase/client";
import { mediaBuyingKeys } from "@/features/media-buying/query-keys";
import type { SearchReport } from "./global-search-model";

/*
 * TODO(move): this read belongs in features/media-buying (queries.ts +
 * query-keys.ts). It lives here only because that domain was being edited in
 * parallel. The key sits under the media-buying root, so every report write
 * (invalidateAfterWrite "performance_reports") already refreshes it.
 */

export const globalSearchKeys = {
  /** Every visible report, period only (no metrics), for the global search. */
  reports: () => [...mediaBuyingKeys.all, "global-search-reports"] as const,
};

/** Period of every report the viewer can read (RLS), newest first. */
export async function getReportsForSearch(): Promise<SearchReport[]> {
  const { data, error } = await supabase
    .from("performance_reports")
    .select("id, client_id, period, period_end")
    .order("period_end", { ascending: false });
  if (error) throw error;
  return data ?? [];
}
