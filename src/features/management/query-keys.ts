export const managementKeys = {
  all: ["management"] as const,
  currentProfile: () => [...managementKeys.all, "current-profile"] as const,
  accountManagers: () => [...managementKeys.all, "account-managers"] as const,
  team: () => [...managementKeys.all, "team"] as const,
  teamAccess: () => [...managementKeys.all, "team-access"] as const,
  groupMemberships: () => [...managementKeys.all, "group-memberships"] as const,
};
