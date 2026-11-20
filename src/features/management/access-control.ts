import type { UserRole } from "../../lib/am.ts";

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
  "pricing.view",
  "catalog.manage",
  "process.manage",
  "team.manage",
  "roles.manage",
] as const;

export type Capability = (typeof CAPABILITIES)[number];

const ACCOUNT_MANAGER_CAPABILITIES: readonly Capability[] = [
  "dashboard.view",
  "portfolio.view",
  "operations.view",
  "setup.view",
  "test_slots.view",
  "commitments.view",
  "reports.portfolio",
  "pricing.view",
];

const TECH_CAPABILITIES: readonly Capability[] = [
  "dashboard.view",
  "operations.view",
  "setup.view",
  "test_slots.view",
  "pricing.view",
];

const MANAGER_CAPABILITIES: readonly Capability[] = [
  ...ACCOUNT_MANAGER_CAPABILITIES,
  "portfolio.import",
  "reports.team",
  "catalog.manage",
  "process.manage",
  "team.manage",
];

export const ROLE_CAPABILITIES: Record<UserRole, ReadonlySet<Capability>> = {
  account_manager: new Set(ACCOUNT_MANAGER_CAPABILITIES),
  tech: new Set(TECH_CAPABILITIES),
  manager: new Set(MANAGER_CAPABILITIES),
  admin: new Set(CAPABILITIES),
};

export function canAccess(role: UserRole | null | undefined, capability: Capability) {
  return role ? (ROLE_CAPABILITIES[role]?.has(capability) ?? false) : false;
}

export function canAccessAny(
  role: UserRole | null | undefined,
  capabilities: readonly Capability[],
) {
  return capabilities.some((capability) => canAccess(role, capability));
}
