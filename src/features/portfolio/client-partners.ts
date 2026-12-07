import { useMemo } from "react";
import type { Tables } from "@/integrations/supabase/types";
import { useTeam } from "@/features/management/queries";
import { clientPartnerKeys } from "./client-partner-keys";
import {
  activeLookupEntries,
  getLookupEntries,
  lookupEntriesQuery,
  lookupEntryFor,
  useLookupEntries,
  useLookupMutations,
} from "./lookup-lists";

/**
 * An entry of the Client Partner list. clients.client_partner_id points here; since
 * Roles and access an entry can be linked to a Hub user with the Client Partner role
 * (profile_id, set only by link_client_partner).
 */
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

/**
 * The list with each linked entry named after its user, as client_overview shows
 * the client's Client Partner. Entries whose user is not loaded keep the list name.
 */
export function clientPartnersWithUserNames<T extends { profile_id: string | null; name: string }>(
  partners: readonly T[] | undefined,
  profiles: readonly { id: string; full_name: string | null }[] | undefined,
): T[] | undefined {
  if (!partners) return undefined;
  const names = new Map((profiles ?? []).map((profile) => [profile.id, profile.full_name?.trim()]));
  return partners.map((partner) => {
    const userName = partner.profile_id ? names.get(partner.profile_id) : undefined;
    return userName ? { ...partner, name: userName } : partner;
  });
}

/**
 * useClientPartners with each linked entry named after its user, for pickers and
 * filters. Same query state; only `data` is renamed.
 */
export function useClientPartnersWithUserNames() {
  const query = useClientPartners();
  const { data: team } = useTeam();
  const data = useMemo(() => clientPartnersWithUserNames(query.data, team), [query.data, team]);
  return { ...query, data };
}
