export const operationsKeys = {
  all: ["operations"] as const,
  setupChecks: (clientId: string) => [...operationsKeys.all, "setup-checks", clientId] as const,
  setupSummary: () => [...operationsKeys.all, "setup-summary"] as const,
  testSlots: (clientId: string) => [...operationsKeys.all, "test-slots", clientId] as const,
  testSlotSummary: () => [...operationsKeys.all, "test-slot-summary"] as const,
  reportingGeos: () => [...operationsKeys.all, "reporting-geos"] as const,
};
