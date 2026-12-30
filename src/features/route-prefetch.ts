import type { QueryClient } from "@tanstack/react-query";
import { accountManagersQuery } from "./management/queries";
import { clientMetaStatusQuery } from "./media-buying/meta-queries";
import {
  clientRequirementsQuery,
  requirementGridQuery,
} from "./operations/api/requirement-queries";
import { clientAdTestRunsQuery } from "./operations/api/test-slot-queries";
import { clientPartnersQuery } from "./portfolio/client-partners";
import { clientStatusesQuery } from "./portfolio/client-statuses";
import { closeModelsQuery } from "./portfolio/close-models";
import { crmsQuery } from "./portfolio/crms";
import { nichesQuery } from "./portfolio/niches";
import { clientOverviewQuery, clientOverviewRowQuery } from "./portfolio/queries";

/**
 * Route loaders (C22). With the router's `defaultPreload: "intent"`, hovering
 * or focusing a link runs them, so a screen's data is often in the cache
 * before the click; on a direct load they start every query in parallel
 * instead of one component after another.
 *
 * They use the same query options as the screens' hooks (same keys and
 * fetchers) and never block or fail navigation: nothing is awaited, and
 * prefetchQuery swallows errors (the screen's own query shows them). Fresh
 * entries (within staleTime) are not fetched again.
 */

/** Today: client_overview, every requirement and the CP filter list. */
export function prefetchToday(queryClient: QueryClient) {
  void queryClient.prefetchQuery(clientOverviewQuery());
  void queryClient.prefetchQuery(requirementGridQuery());
  void queryClient.prefetchQuery(clientPartnersQuery());
}

/** Pipeline: client_overview and the CP filter list. */
export function prefetchPipeline(queryClient: QueryClient) {
  void queryClient.prefetchQuery(clientOverviewQuery());
  void queryClient.prefetchQuery(clientPartnersQuery());
}

/** All clients: client_overview, statuses and the CP and niche filter lists. */
export function prefetchClientsList(queryClient: QueryClient) {
  void queryClient.prefetchQuery(clientOverviewQuery());
  void queryClient.prefetchQuery(clientStatusesQuery());
  void queryClient.prefetchQuery(clientPartnersQuery());
  void queryClient.prefetchQuery(nichesQuery());
}

/**
 * Client page: the row (from the cached list when there is one), and, in the
 * same round trip, everything the Overview tab needs that only depends on the
 * client id: requirements, ad test runs, Meta connection, statuses, owners and the
 * four lists.
 */
export function prefetchClientPage(queryClient: QueryClient, clientId: string) {
  if (!clientId) return;
  void queryClient.prefetchQuery(clientOverviewRowQuery(queryClient, clientId));
  void queryClient.prefetchQuery(clientRequirementsQuery(clientId));
  void queryClient.prefetchQuery(clientAdTestRunsQuery(clientId));
  void queryClient.prefetchQuery(clientMetaStatusQuery(clientId));
  void queryClient.prefetchQuery(clientStatusesQuery());
  void queryClient.prefetchQuery(accountManagersQuery());
  void queryClient.prefetchQuery(clientPartnersQuery());
  void queryClient.prefetchQuery(nichesQuery());
  void queryClient.prefetchQuery(closeModelsQuery());
  void queryClient.prefetchQuery(crmsQuery());
}
