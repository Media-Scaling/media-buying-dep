import { useMemo } from "react";
import { lookupSelectOptions, type LookupOption } from "@/features/portfolio/client-fields";
import { useClientPartners } from "@/features/portfolio/client-partners";
import { useNiches } from "@/features/portfolio/niches";

export type LookupFieldState = {
  options: LookupOption[];
  loading: boolean;
  /** Ready-to-show problem with the list (failed to load, or empty), or null. */
  problem: string | null;
};

function fieldState(
  query: { data: unknown[] | undefined; isPending: boolean; error: unknown },
  options: LookupOption[],
  label: string,
): LookupFieldState {
  if (query.error) return { options, loading: false, problem: `Couldn't load the ${label} list.` };
  const loading = query.isPending;
  const hasActive = options.length > 0;
  return {
    options,
    loading,
    problem:
      !loading && !hasActive
        ? `No ${label}s yet. An admin or manager adds them in Settings.`
        : null,
  };
}

/**
 * Options for the Client Partner and Niche pickers of a client form. `current`
 * is the saved client's value, kept selectable (labelled archived) when archived.
 */
export function useClientLookupOptions(current?: {
  clientPartnerId: string | null;
  clientPartnerName: string | null;
  nicheId: string | null;
}) {
  const partnersQuery = useClientPartners();
  const nichesQuery = useNiches();
  const currentCpId = current?.clientPartnerId ?? null;
  const currentCpName = current?.clientPartnerName ?? null;
  const currentNicheId = current?.nicheId ?? null;

  const clientPartnerOptions = useMemo(
    () => lookupSelectOptions(partnersQuery.data, currentCpId, currentCpName),
    [partnersQuery.data, currentCpId, currentCpName],
  );
  const nicheOptions = useMemo(
    () => lookupSelectOptions(nichesQuery.data, currentNicheId),
    [nichesQuery.data, currentNicheId],
  );

  return {
    clientPartner: fieldState(partnersQuery, clientPartnerOptions, "Client Partner"),
    niche: fieldState(nichesQuery, nicheOptions, "niche"),
  };
}
