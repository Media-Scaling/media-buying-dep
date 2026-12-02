import type { QueryClient } from "@tanstack/react-query";
import type { TablesUpdate } from "@/integrations/supabase/types";
import { applyOptimistic, type CachePatch } from "../optimistic-cache";
import type { ClientOverviewRow } from "./client-overview";
import { clientPartnerKeys } from "./client-partner-keys";
import { patchClientRow, patchClientRows, type ClientRowLookups } from "./client-row-patch";
import { clientStatusKeys } from "./client-status-keys";
import { closeModelKeys } from "./close-model-keys";
import { crmKeys } from "./crm-keys";
import { nicheKeys } from "./niche-keys";
import { portfolioKeys } from "./query-keys";

/** The display-name lists already in the cache (none is fetched for this). */
function cachedLookups(queryClient: QueryClient): ClientRowLookups {
  return {
    statuses: queryClient.getQueryData(clientStatusKeys.all),
    clientPartners: queryClient.getQueryData(clientPartnerKeys.all),
    niches: queryClient.getQueryData(nicheKeys.all),
    closeModels: queryClient.getQueryData(closeModelKeys.all),
    crms: queryClient.getQueryData(crmKeys.all),
  };
}

/**
 * Shows a client edit on every screen before the write returns (C22): patches
 * the client's row in the client_overview list (Today, Pipeline, Clients,
 * Overview) and on its client page. Returns the rollback for a failed write.
 */
export function patchClientsInCache(
  queryClient: QueryClient,
  clientIds: readonly string[],
  payload: TablesUpdate<"clients">,
) {
  const ids = new Set(clientIds);
  const lookups = cachedLookups(queryClient);
  const patches: CachePatch[] = [
    {
      queryKey: portfolioKeys.overview(),
      update: (rows) => patchClientRows(rows as ClientOverviewRow[], ids, payload, lookups),
    },
    ...[...ids].map((clientId) => ({
      queryKey: portfolioKeys.client(clientId),
      update: (row: unknown) => patchClientRow(row as ClientOverviewRow, payload, lookups),
    })),
  ];
  return applyOptimistic(queryClient, patches);
}
