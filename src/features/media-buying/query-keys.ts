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
  /** management_dashboard: the shared block of the Overview and Reports (0015). */
  managementDashboard: (params: RpcKeyParams) =>
    [...mediaBuyingKeys.all, "management-dashboard", params] as const,
  /** performance_by_client: the clients list / inspector rows. */
  performanceByClient: (params: RpcKeyParams) =>
    [...mediaBuyingKeys.all, "performance-by-client", params] as const,
  /** performance_series: daily values for sparklines. */
  performanceSeries: (params: RpcKeyParams) =>
    [...mediaBuyingKeys.all, "performance-series", params] as const,
  /** client_meta_status of one client. */
  metaStatus: (clientId: string) => [...mediaBuyingKeys.all, "meta-status", clientId] as const,
  /** Ad accounts the Meta token can read (account picker). */
  metaAccounts: () => [...mediaBuyingKeys.all, "meta-accounts"] as const,
  /** performance_day_sources of one client and period. */
  daySources: (clientId: string, range: { from: string; to: string } | null) =>
    [...mediaBuyingKeys.all, "day-sources", clientId, range] as const,
  /** Meta days per client in a period (Overview and Reports). */
  metaPeriod: (range: { from: string; to: string }) =>
    [...mediaBuyingKeys.all, "meta-period", range] as const,
};
