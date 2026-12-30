import { managementKeys } from "./management/query-keys.ts";
import { mediaBuyingKeys } from "./media-buying/query-keys.ts";
import { notificationKeys } from "./notifications/query-keys.ts";
import { operationsKeys } from "./operations/query-keys.ts";
import { stageRequirementKeys } from "./operations/stage-requirement-keys.ts";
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
  stageRequirements: stageRequirementKeys,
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
  | "client_requirements"
  | "stage_requirements"
  | "stage_requirement_close_models"
  | "ad_tests"
  | "ad_test_runs"
  | "performance_reports"
  | "client_statuses"
  | "client_partners"
  | "niches"
  | "close_models"
  | "crms"
  | "meta"
  | "team";

/**
 * Every cache root that shows data from each source. Roots, not individual
 * keys, so a new query under a domain is covered automatically.
 *
 * - client_overview (portfolio) joins clients, statuses, requirements, ad
 *   test runs and month-to-date reports, so every client-side change refreshes it.
 * - Ad test runs (0017) also log the client's activity history (portfolio).
 * - Approving the last requirement of a stage moves the client to the next
 *   stage in the database (0014), so a requirement change refreshes the same
 *   roots as a client change.
 * - Requirement catalog edits (add, rename, archive, reorder) change the Assets
 *   grid columns, the client checklists and the stage counts in client_overview.
 * - Close model tags of a requirement (0027) decide which clients see and count
 *   it: same screens as a catalog edit, plus the checklist counts per close
 *   model (operations).
 * - The Assets grid and client tabs live under operations.
 * - Reports and the client Performance tab live under media-buying.
 * - Client Partner and niche names (0007), close model and CRM names (0012)
 *   come from their lists through client_overview, so a rename refreshes every
 *   screen that shows clients.
 * - meta is a sync or an event choice made here: it changes the connection, the
 *   day sources and every total, month to date in client_overview included.
 */
export const INVALIDATION_MAP: Record<DataSource, ReadonlyArray<readonly string[]>> = {
  clients: [portfolioKeys.all, operationsKeys.all, mediaBuyingKeys.all],
  client_requirements: [portfolioKeys.all, operationsKeys.all, mediaBuyingKeys.all],
  stage_requirements: [stageRequirementKeys.all, portfolioKeys.all, operationsKeys.all],
  stage_requirement_close_models: [stageRequirementKeys.all, portfolioKeys.all, operationsKeys.all],
  ad_tests: [portfolioKeys.all, operationsKeys.all],
  ad_test_runs: [portfolioKeys.all, operationsKeys.all],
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
  meta: [mediaBuyingKeys.all, portfolioKeys.all],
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
