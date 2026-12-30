import type { UserRole } from "../../lib/am.ts";

/**
 * Role model (Roles and access, migrations 0020/0021). Hierarchy, highest first:
 * admin > manager > media_buyer > client_partner > viewer. This file is the only
 * place that maps roles to what they may do; screens ask canAccess() or one of the
 * helpers below instead of comparing role strings. The database enforces the same
 * rules (RLS, triggers and RPCs); these checks only decide what the UI offers.
 */
export const CAPABILITIES = [
  "dashboard.view",
  "portfolio.view",
  "portfolio.import",
  "operations.view",
  "setup.view",
  "test_slots.view",
  "commitments.view",
  "reports.portfolio",
  "reports.team",
  /** The By Media Buyer report for every Media Buyer (else only their own row). */
  "reports.team_all",
  "pricing.view",
  /** Create a client (Add client). */
  "clients.create",
  /** Edit a client's detail fields (name, company, offer, niche, ticket, links...). */
  "clients.edit_details",
  /**
   * Change one client's Status (status_id) from the client page. Client Partners
   * may do it on their own clients (F14); bulk status on the Clients list stays
   * clients.write.
   */
  "clients.edit_status",
  /**
   * Change a client's expected launch date and launched-on date after it is
   * created (Client launch date, 0024). Client Partners only set the expected
   * date on the New client form.
   */
  "clients.edit_launch_dates",
  /**
   * Every other client-data write: stage, Client Partner, requirements, assets,
   * reports, ad tests and runs, bulk status. See canWrite().
   */
  "clients.write",
  /** Change a client's Media Buyer (clients.assigned_am_id). */
  "clients.assign_media_buyer",
  "clients.delete",
  /** Read one client's Meta ad account now ("Sync now"). */
  "clients.sync_meta",
  "catalog.manage",
  "process.manage",
  "team.manage",
  "roles.manage",
] as const;

export type Capability = (typeof CAPABILITIES)[number];

// Read-only (default for new Google sign-ins). The database blocks every write for
// this role; these capabilities only decide which screens it can open.
const VIEWER_CAPABILITIES: readonly Capability[] = [
  "dashboard.view",
  "portfolio.view",
  "operations.view",
  "setup.view",
  "test_slots.view",
  "reports.portfolio",
];

// Reads only their own clients (RLS). Creates clients and edits the detail fields and
// Status of their own clients; read-only everywhere else.
const CLIENT_PARTNER_CAPABILITIES: readonly Capability[] = [
  ...VIEWER_CAPABILITIES,
  "clients.create",
  "clients.edit_details",
  "clients.edit_status",
];

// Reads and writes only the clients they are Media Buyer of (RLS). Cannot change a
// client's Media Buyer. Sees the By Media Buyer report for their own portfolio only.
const MEDIA_BUYER_CAPABILITIES: readonly Capability[] = [
  ...CLIENT_PARTNER_CAPABILITIES,
  "commitments.view",
  "pricing.view",
  "portfolio.import",
  "reports.team",
  "clients.write",
  "clients.edit_launch_dates",
];

// Every client, every client-data write. No Team & access, no Settings.
const MANAGER_CAPABILITIES: readonly Capability[] = [
  ...MEDIA_BUYER_CAPABILITIES,
  "reports.team_all",
  "clients.assign_media_buyer",
  "clients.delete",
  "clients.sync_meta",
];

export const ROLE_CAPABILITIES: Record<UserRole, ReadonlySet<Capability>> = {
  admin: new Set(CAPABILITIES),
  manager: new Set(MANAGER_CAPABILITIES),
  media_buyer: new Set(MEDIA_BUYER_CAPABILITIES),
  client_partner: new Set(CLIENT_PARTNER_CAPABILITIES),
  viewer: new Set(VIEWER_CAPABILITIES),
  // Legacy values (no profile can hold them since 0021; dropped in Database cleanup).
  // The database maps both to media_buyer, so the UI does the same.
  account_manager: new Set(MEDIA_BUYER_CAPABILITIES),
  tech: new Set(MEDIA_BUYER_CAPABILITIES),
};

/** Roles that can be a client's Media Buyer (clients.assigned_am_id). */
export const MEDIA_BUYER_ROLES = [
  "admin",
  "manager",
  "media_buyer",
] as const satisfies readonly UserRole[];

export function isMediaBuyerRole(role: UserRole | null | undefined) {
  return role != null && (MEDIA_BUYER_ROLES as readonly UserRole[]).includes(role);
}

export function canAccess(role: UserRole | null | undefined, capability: Capability) {
  return role ? (ROLE_CAPABILITIES[role]?.has(capability) ?? false) : false;
}

export function canAccessAny(
  role: UserRole | null | undefined,
  capabilities: readonly Capability[],
) {
  return capabilities.some((capability) => canAccess(role, capability));
}

/**
 * Whether this role may change client data beyond a client's detail fields and
 * Status: stage, bulk status, requirements, assets, reports, ad tests and runs (admin, manager, Media
 * Buyer). Client Partners and viewers get false; finer rules (own clients, Media
 * Buyer changes, delete) still apply on top. The database enforces the same rule.
 */
export function canWrite(role: UserRole | null | undefined) {
  return canAccess(role, "clients.write");
}

/** Whether this role may add a client (admin, manager, Media Buyer, Client Partner). */
export function canCreateClient(role: UserRole | null | undefined) {
  return canAccess(role, "clients.create");
}

/**
 * Media Buyer (assigned_am_id) a new client starts with: null for roles that set it
 * later (admin, manager) and for Client Partners (the database refuses any value);
 * the creator for a Media Buyer.
 */
export function newClientMediaBuyerId(
  profile: { id: string; role: UserRole } | null | undefined,
): string | null {
  if (!profile) return null;
  if (canAccess(profile.role, "clients.assign_media_buyer")) return null;
  return canWrite(profile.role) ? profile.id : null;
}
