export const portfolioKeys = {
  all: ["portfolio"] as const,
  clients: () => [...portfolioKeys.all, "clients"] as const,
  client: (clientId: string) => [...portfolioKeys.all, "client", clientId] as const,
  assignmentHistory: (clientId: string) =>
    [...portfolioKeys.all, "assignment-history", clientId] as const,
  importIdentities: () => [...portfolioKeys.all, "import-identities"] as const,
  operationOverview: () => [...portfolioKeys.all, "operation-overview"] as const,
  riskOverview: () => [...portfolioKeys.all, "risk-overview"] as const,
};
