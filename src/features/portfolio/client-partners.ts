import type { Tables } from "@/integrations/supabase/types";
import { clientPartnerKeys } from "./client-partner-keys";
import {
  activeLookupEntries,
  getLookupEntries,
  lookupEntriesQuery,
  lookupEntryFor,
  useLookupEntries,
  useLookupMutations,
} from "./lookup-lists";

/** A Client Partner (CP). Not an app user. clients.client_partner_id points here. */
export type ClientPartner = Tables<"client_partners">;

export { clientPartnerKeys };

/** Every CP, archived included, ordered by sort_order then name. */
export function getClientPartners() {
  return getLookupEntries("client_partners");
}

/** Shared by useClientPartners and the route loaders that prefetch it. */
export function clientPartnersQuery() {
  return lookupEntriesQuery("client_partners", clientPartnerKeys.all);
}

export function useClientPartners() {
  return useLookupEntries("client_partners", clientPartnerKeys.all);
}

/** CPs that can be newly assigned. */
export function activeClientPartners(partners: readonly ClientPartner[] | undefined) {
  return activeLookupEntries(partners);
}

export function clientPartnerFor(
  partners: readonly ClientPartner[] | undefined,
  id: string | null | undefined,
) {
  return lookupEntryFor(partners, id);
}

/**
 * create(name), importList(names), rename({id, name}), setArchived({id, archived}),
 * reorder(ids). Each is a React Query mutation; errors are LookupWriteError.
 */
export function useClientPartnerMutations() {
  return useLookupMutations("client_partners");
}
