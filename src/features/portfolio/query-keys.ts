export const portfolioKeys = {
  all: ["portfolio"] as const,
  /** Every row of client_overview (Overview, Pipeline, Clients list, Assets grid, Reports). */
  overview: () => [...portfolioKeys.all, "overview"] as const,
  /** One row of client_overview (client page). */
  client: (clientId: string) => [...portfolioKeys.all, "client", clientId] as const,
  /** Activity history of one client (activity_events). */
  assignmentHistory: (clientId: string) =>
    [...portfolioKeys.all, "assignment-history", clientId] as const,
  importIdentities: () => [...portfolioKeys.all, "import-identities"] as const,
  operationOverview: () => [...portfolioKeys.all, "operation-overview"] as const,
  /** pipeline_series: pipeline counts per day (client_daily_snapshots). */
  pipelineSeries: (params: Readonly<Record<string, string | boolean | readonly string[] | null>>) =>
    [...portfolioKeys.all, "pipeline-series", params] as const,
};
