import type { Tables } from "@/integrations/supabase/types";
import { closeModelKeys } from "./close-model-keys";
import {
  activeLookupEntries,
  getLookupEntries,
  lookupEntriesQuery,
  lookupEntryFor,
  useLookupEntries,
  useLookupMutations,
} from "./lookup-lists";

/** A client close model (migration 0012). clients.close_model_id points here. */
export type CloseModel = Tables<"close_models">;

export { closeModelKeys };

/** Every close model, archived included, ordered by sort_order then name. */
export function getCloseModels() {
  return getLookupEntries("close_models");
}

/** Shared by useCloseModels and the route loaders that prefetch it. */
export function closeModelsQuery() {
  return lookupEntriesQuery("close_models", closeModelKeys.all);
}

export function useCloseModels() {
  return useLookupEntries("close_models", closeModelKeys.all);
}

/** Close models that can be newly assigned. */
export function activeCloseModels(closeModels: readonly CloseModel[] | undefined) {
  return activeLookupEntries(closeModels);
}

export function closeModelFor(
  closeModels: readonly CloseModel[] | undefined,
  id: string | null | undefined,
) {
  return lookupEntryFor(closeModels, id);
}

/**
 * create(name), importList(names), rename({id, name}), setArchived({id, archived}),
 * reorder(ids). Each is a React Query mutation; errors are LookupWriteError.
 */
export function useCloseModelMutations() {
  return useLookupMutations("close_models");
}
