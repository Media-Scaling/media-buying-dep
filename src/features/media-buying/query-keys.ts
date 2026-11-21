export const mediaBuyingKeys = {
  all: ["media-buying"] as const,
  reports: (clientId?: string) =>
    clientId
      ? ([...mediaBuyingKeys.all, "reports", clientId] as const)
      : ([...mediaBuyingKeys.all, "reports"] as const),
  monthToDate: (clientId?: string) =>
    clientId
      ? ([...mediaBuyingKeys.all, "month-to-date", clientId] as const)
      : ([...mediaBuyingKeys.all, "month-to-date"] as const),
  portfolioMonthToDate: () => [...mediaBuyingKeys.all, "portfolio-month-to-date"] as const,
  reportCampaigns: (reportId: string | null) =>
    [...mediaBuyingKeys.all, "report-campaigns", reportId] as const,
};
