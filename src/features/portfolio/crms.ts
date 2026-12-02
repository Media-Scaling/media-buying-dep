import type { Tables } from "@/integrations/supabase/types";
import { crmKeys } from "./crm-keys";
import {
  activeLookupEntries,
  getLookupEntries,
  lookupEntriesQuery,
  lookupEntryFor,
  useLookupEntries,
  useLookupMutations,
} from "./lookup-lists";

/** A CRM the client uses (migration 0012). clients.crm_id points here. */
export type Crm = Tables<"crms">;

export { crmKeys };

/** Every CRM, archived included, ordered by sort_order then name. */
export function getCrms() {
  return getLookupEntries("crms");
}

/** Shared by useCrms and the route loaders that prefetch it. */
export function crmsQuery() {
  return lookupEntriesQuery("crms", crmKeys.all);
}

export function useCrms() {
  return useLookupEntries("crms", crmKeys.all);
}

/** CRMs that can be newly assigned. */
export function activeCrms(crms: readonly Crm[] | undefined) {
  return activeLookupEntries(crms);
}

export function crmFor(crms: readonly Crm[] | undefined, id: string | null | undefined) {
  return lookupEntryFor(crms, id);
}

/**
 * create(name), importList(names), rename({id, name}), setArchived({id, archived}),
 * reorder(ids). Each is a React Query mutation; errors are LookupWriteError.
 */
export function useCrmMutations() {
  return useLookupMutations("crms");
}
