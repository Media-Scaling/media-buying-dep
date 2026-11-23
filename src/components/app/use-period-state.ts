import { useNavigate, useSearch } from "@tanstack/react-router";
import { useCallback, useMemo } from "react";
import { formatRangeLabel } from "@/features/media-buying/period-display";
import {
  nextPeriodSearch,
  parsePeriodSearch,
  resolvePeriod,
  type PeriodSearch,
  type ResolvedPeriod,
} from "@/features/media-buying/period-search";
import type { PerformanceFilters } from "@/features/media-buying/performance-model";
import { CP_FILTER_NONE, matchesLookupFilter } from "@/lib/am";

export type PeriodState = ResolvedPeriod & {
  /** Merge a change into the URL (replaces the history entry). */
  update: (patch: Partial<Record<keyof PeriodSearch, string | undefined>>) => void;
  /** Partner / niche filters for the period RPCs ("Unassigned" is not sent). */
  filters: Pick<PerformanceFilters, "clientPartnerIds" | "nicheIds">;
  /** Client-side match of a client_overview row against the Partner / Niche filters. */
  matchesClient: (row: { client_partner_id: string | null; niche_id: string | null }) => boolean;
  currentYear: number;
};

/**
 * Period, comparison and Partner / Niche filters, read from and written to the
 * URL search params (see features/media-buying/period-search.ts). Pass
 * `allowNone` on screens that offer "Unassigned" / "No niche"; elsewhere those
 * values are ignored.
 */
export function usePeriodState({ allowNone = false }: { allowNone?: boolean } = {}): PeriodState {
  const search = useSearch({ strict: false }) as Record<string, unknown>;
  const navigate = useNavigate();
  const resolved = useMemo(() => {
    const parsed = parsePeriodSearch(search);
    const period = resolvePeriod(parsed);
    if (!allowNone) {
      if (period.partner === CP_FILTER_NONE) period.partner = "";
      if (period.niche === CP_FILTER_NONE) period.niche = "";
    }
    return period;
  }, [search, allowNone]);

  const update = useCallback<PeriodState["update"]>(
    (patch) => {
      void navigate({
        to: ".",
        search: (previous: Record<string, unknown>) => nextPeriodSearch(previous, patch),
        replace: true,
      } as never);
    },
    [navigate],
  );

  return useMemo(() => {
    const filters: PeriodState["filters"] = {};
    if (resolved.partner && resolved.partner !== CP_FILTER_NONE) {
      filters.clientPartnerIds = [resolved.partner];
    }
    if (resolved.niche && resolved.niche !== CP_FILTER_NONE) filters.nicheIds = [resolved.niche];
    return {
      ...resolved,
      update,
      filters,
      matchesClient: (row) =>
        matchesLookupFilter(row.client_partner_id, resolved.partner) &&
        matchesLookupFilter(row.niche_id, resolved.niche),
      currentYear: Number(resolved.range.to.slice(0, 4)),
    };
  }, [resolved, update]);
}

/** Label of the comparison range ("Oct 1 to 23"), or why there is none. */
export function compareLabel(
  state: Pick<PeriodState, "compare" | "comparePreset" | "currentYear">,
) {
  if (state.compare) return formatRangeLabel(state.compare, state.currentYear);
  return state.comparePreset === "custom" ? "Pick dates" : "Off";
}
