import { managementKeys } from "./management/query-keys.ts";
import { mediaBuyingKeys } from "./media-buying/query-keys.ts";
import { notificationKeys } from "./notifications/query-keys.ts";
import { operationsKeys } from "./operations/query-keys.ts";
import { clientPartnerKeys } from "./portfolio/client-partner-keys.ts";
import { closeModelKeys } from "./portfolio/close-model-keys.ts";
import { crmKeys } from "./portfolio/crm-keys.ts";
import { clientStatusKeys } from "./portfolio/client-status-keys.ts";
import { nicheKeys } from "./portfolio/niche-keys.ts";
import { portfolioKeys } from "./portfolio/query-keys.ts";

/**
 * The one query-key factory. Each domain owns a distinct root so a change can
 * invalidate exactly the screens that show that data (see data-sync.ts).
 */
export const queryKeys = {
  portfolio: portfolioKeys,
  operations: operationsKeys,
  mediaBuying: mediaBuyingKeys,
  clientStatuses: clientStatusKeys,
  clientPartners: clientPartnerKeys,
  niches: nicheKeys,
  closeModels: closeModelKeys,
  crms: crmKeys,
  management: managementKeys,
  notifications: notificationKeys,
} as const;

/** Tables (or groups) whose changes the app reacts to. */
export type DataSource =
  | "clients"
  | "client_assets"
  | "ad_tests"
  | "performance_reports"
  | "client_statuses"
  | "client_partners"
  | "niches"
  | "close_models"
  | "crms"
  | "team";

/**
 * Every cache root that shows data from each source. Roots, not individual
 * keys, so a new query under a domain is covered automatically.
 *
 * - client_overview (portfolio) joins clients, statuses, assets, ad tests and
 *   month-to-date reports, so every client-side change refreshes it.
 * - The Assets grid and client tabs live under operations.
 * - Reports and the client Performance tab live under media-buying.
 * - Client Partner and niche names (0007), close model and CRM names (0012)
 *   come from their lists through client_overview, so a rename refreshes every
 *   screen that shows clients.
 */
export const INVALIDATION_MAP: Record<DataSource, ReadonlyArray<readonly string[]>> = {
  clients: [portfolioKeys.all, operationsKeys.all, mediaBuyingKeys.all],
  client_assets: [portfolioKeys.all, operationsKeys.all],
  ad_tests: [portfolioKeys.all, operationsKeys.all],
  performance_reports: [portfolioKeys.all, mediaBuyingKeys.all],
  client_statuses: [
    clientStatusKeys.all,
    portfolioKeys.all,
    operationsKeys.all,
    mediaBuyingKeys.all,
  ],
  client_partners: [
    clientPartnerKeys.all,
    portfolioKeys.all,
    operationsKeys.all,
    mediaBuyingKeys.all,
  ],
  niches: [nicheKeys.all, portfolioKeys.all, operationsKeys.all, mediaBuyingKeys.all],
  close_models: [closeModelKeys.all, portfolioKeys.all, operationsKeys.all, mediaBuyingKeys.all],
  crms: [crmKeys.all, portfolioKeys.all, operationsKeys.all, mediaBuyingKeys.all],
  team: [managementKeys.all, portfolioKeys.all],
};

/** Distinct cache roots to invalidate after changes to the given sources. */
export function keysToInvalidate(sources: Iterable<DataSource>) {
  const byRoot = new Map<string, readonly string[]>();
  for (const source of sources) {
    for (const key of INVALIDATION_MAP[source]) byRoot.set(key.join("/"), key);
  }
  return [...byRoot.values()];
}
