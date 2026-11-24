/** Serializable RPC arguments (see performanceKeyParams in performance-model.ts). */
type RpcKeyParams = Readonly<Record<string, string | boolean | readonly string[] | null>>;

export const mediaBuyingKeys = {
  all: ["media-buying"] as const,
  reports: (clientId?: string) =>
    clientId
      ? ([...mediaBuyingKeys.all, "reports", clientId] as const)
      : ([...mediaBuyingKeys.all, "reports"] as const),
  /** client_performance_month_to_date for one client (client page). */
  monthToDate: (clientId: string) => [...mediaBuyingKeys.all, "month-to-date", clientId] as const,
  reportCampaigns: (reportId: string | null) =>
    [...mediaBuyingKeys.all, "report-campaigns", reportId] as const,
  /** performance_summary: one period (+ comparison) for the Overview / Reports cards. */
  performanceSummary: (params: RpcKeyParams) =>
    [...mediaBuyingKeys.all, "performance-summary", params] as const,
  /** performance_by_client: the clients list / inspector rows. */
  performanceByClient: (params: RpcKeyParams) =>
    [...mediaBuyingKeys.all, "performance-by-client", params] as const,
  /** performance_series: daily values for sparklines. */
  performanceSeries: (params: RpcKeyParams) =>
    [...mediaBuyingKeys.all, "performance-series", params] as const,
};
