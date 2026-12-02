import type { Tables } from "@/integrations/supabase/types";
import { nicheKeys } from "./niche-keys";
import {
  activeLookupEntries,
  getLookupEntries,
  lookupEntriesQuery,
  lookupEntryFor,
  useLookupEntries,
  useLookupMutations,
} from "./lookup-lists";

/** A client niche. clients.niche_id points here. */
export type Niche = Tables<"niches">;

export { nicheKeys };

/** Every niche, archived included, ordered by sort_order then name. */
export function getNiches() {
  return getLookupEntries("niches");
}

/** Shared by useNiches and the route loaders that prefetch it. */
export function nichesQuery() {
  return lookupEntriesQuery("niches", nicheKeys.all);
}

export function useNiches() {
  return useLookupEntries("niches", nicheKeys.all);
}

/** Niches that can be newly assigned. */
export function activeNiches(niches: readonly Niche[] | undefined) {
  return activeLookupEntries(niches);
}

export function nicheFor(niches: readonly Niche[] | undefined, id: string | null | undefined) {
  return lookupEntryFor(niches, id);
}

/**
 * create(name), importList(names), rename({id, name}), setArchived({id, archived}),
 * reorder(ids). Each is a React Query mutation; errors are LookupWriteError.
 */
export function useNicheMutations() {
  return useLookupMutations("niches");
}
