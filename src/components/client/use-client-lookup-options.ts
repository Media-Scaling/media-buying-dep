import { useMemo } from "react";
import { lookupSelectOptions, type LookupOption } from "@/features/portfolio/client-fields";
import { useClientPartnersWithUserNames } from "@/features/portfolio/client-partners";
import { useCloseModels } from "@/features/portfolio/close-models";
import { useCrms } from "@/features/portfolio/crms";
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
    problem: !loading && !hasActive ? `No ${label}s yet. An admin adds them in Settings.` : null,
  };
}

/**
 * Options for the Client Partner, Niche, Close model and CRM pickers of a client
 * form. `current` is the saved client's value, kept selectable (labelled
 * archived) when archived.
 */
export function useClientLookupOptions(current?: {
  clientPartnerId: string | null;
  clientPartnerName: string | null;
  nicheId: string | null;
  closeModelId: string | null;
  closeModelName: string | null;
  crmId: string | null;
  crmName: string | null;
}) {
  // Linked list entries read as their user's name (as client_overview does).
  const partnersQuery = useClientPartnersWithUserNames();
  const nichesQuery = useNiches();
  const closeModelsQuery = useCloseModels();
  const crmsQuery = useCrms();
  const currentCpId = current?.clientPartnerId ?? null;
  const currentCpName = current?.clientPartnerName ?? null;
  const currentNicheId = current?.nicheId ?? null;
  const currentCloseModelId = current?.closeModelId ?? null;
  const currentCloseModelName = current?.closeModelName ?? null;
  const currentCrmId = current?.crmId ?? null;
  const currentCrmName = current?.crmName ?? null;

  const clientPartnerOptions = useMemo(
    () => lookupSelectOptions(partnersQuery.data, currentCpId, currentCpName),
    [partnersQuery.data, currentCpId, currentCpName],
  );
  const nicheOptions = useMemo(
    () => lookupSelectOptions(nichesQuery.data, currentNicheId),
    [nichesQuery.data, currentNicheId],
  );
  const closeModelOptions = useMemo(
    () => lookupSelectOptions(closeModelsQuery.data, currentCloseModelId, currentCloseModelName),
    [closeModelsQuery.data, currentCloseModelId, currentCloseModelName],
  );
  const crmOptions = useMemo(
    () => lookupSelectOptions(crmsQuery.data, currentCrmId, currentCrmName),
    [crmsQuery.data, currentCrmId, currentCrmName],
  );

  return {
    clientPartner: fieldState(partnersQuery, clientPartnerOptions, "Client Partner"),
    niche: fieldState(nichesQuery, nicheOptions, "niche"),
    closeModel: fieldState(closeModelsQuery, closeModelOptions, "close model"),
    crm: fieldState(crmsQuery, crmOptions, "CRM"),
  };
}
