export const operationsKeys = {
  all: ["operations"] as const,
  /** One client's requirements (client_requirements with the catalog entry embedded). */
  clientRequirements: (clientId: string) =>
    [...operationsKeys.all, "client-requirements", clientId] as const,
  /** Every visible client's requirements (Assets grid, global search). */
  requirementGrid: () => [...operationsKeys.all, "requirement-grid"] as const,
  testSlots: (clientId: string) => [...operationsKeys.all, "test-slots", clientId] as const,
  testSlotSummary: () => [...operationsKeys.all, "test-slot-summary"] as const,
};
