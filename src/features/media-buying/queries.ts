import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import type { ClientPerformanceMonthToDate, PerformanceReport, ReportCampaign } from "@/lib/am";
import { isValidRange } from "@/lib/compare-periods";
import {
  performanceKeyParams,
  periodRpcArgs,
  seriesRpcArgs,
  toClientPerformance,
  toManagementDashboard,
  toMetricSeriesPoint,
  type PerformancePeriodParams,
  type PerformanceSeriesParams,
} from "./performance-model";
import { mediaBuyingKeys } from "./query-keys";

export async function getClientReports(clientId: string) {
  const { data, error } = await supabase
    .from("performance_reports")
    .select("*")
    .eq("client_id", clientId)
    .order("period_end", { ascending: false })
    .order("period", { ascending: false });
  if (error) throw error;
  return (data ?? []) as unknown as PerformanceReport[];
}

export function useClientReports(clientId: string) {
  return useQuery({
    queryKey: mediaBuyingKeys.reports(clientId),
    queryFn: () => getClientReports(clientId),
    enabled: Boolean(clientId),
  });
}

export async function getReportCampaigns(reportId: string) {
  const { data, error } = await supabase
    .from("performance_report_campaigns")
    .select("*")
    .eq("report_id", reportId)
    .order("spend", { ascending: false });
  if (error) throw error;
  return (data ?? []) as unknown as ReportCampaign[];
}

export function useReportCampaigns(reportId: string | null) {
  return useQuery({
    queryKey: mediaBuyingKeys.reportCampaigns(reportId),
    queryFn: () => getReportCampaigns(reportId as string),
    enabled: Boolean(reportId),
  });
}

/** Month-to-date performance of one client (client page). */
export async function getClientMonthToDatePerformance(clientId: string) {
  const { data, error } = await supabase
    .from("client_performance_month_to_date")
    .select("*")
    .eq("client_id", clientId)
    .maybeSingle();
  if (error) throw error;
  return (data ?? null) as unknown as ClientPerformanceMonthToDate | null;
}

export function useClientMonthToDatePerformance(clientId: string) {
  return useQuery({
    queryKey: mediaBuyingKeys.monthToDate(clientId),
    queryFn: () => getClientMonthToDatePerformance(clientId),
    enabled: Boolean(clientId),
  });
}

// --- Period comparison and daily series (migration 0008) ---

/**
 * The management dashboard block (Overview and the top of Reports): client
 * counts, results and the sales funnel for a period and, optionally, a
 * comparison period. Same arguments as performance_by_client.
 */
export async function getManagementDashboard(params: PerformancePeriodParams) {
  const { data, error } = await supabase
    .rpc("management_dashboard", periodRpcArgs(params))
    .single();
  if (error) throw error;
  return toManagementDashboard(data as Record<string, unknown>);
}

export function useManagementDashboard(params: PerformancePeriodParams, enabled = true) {
  return useQuery({
    queryKey: mediaBuyingKeys.managementDashboard(performanceKeyParams(periodRpcArgs(params))),
    queryFn: () => getManagementDashboard(params),
    enabled: enabled && isValidRange(params.range),
    placeholderData: keepPreviousData,
  });
}

/** One row per client in scope, ordered by spend (clients list / inspector). */
export async function getPerformanceByClient(params: PerformancePeriodParams) {
  const { data, error } = await supabase.rpc("performance_by_client", periodRpcArgs(params));
  if (error) throw error;
  return ((data ?? []) as Record<string, unknown>[]).map(toClientPerformance);
}

export function usePerformanceByClient(params: PerformancePeriodParams, enabled = true) {
  return useQuery({
    queryKey: mediaBuyingKeys.performanceByClient(performanceKeyParams(periodRpcArgs(params))),
    queryFn: () => getPerformanceByClient(params),
    enabled: enabled && isValidRange(params.range),
    placeholderData: keepPreviousData,
  });
}

/** Daily values for sparklines; every day of the range is present. */
export async function getMetricSeries(params: PerformanceSeriesParams) {
  const { data, error } = await supabase.rpc("performance_series", seriesRpcArgs(params));
  if (error) throw error;
  return ((data ?? []) as Record<string, unknown>[]).map(toMetricSeriesPoint);
}

export function useMetricSeries(params: PerformanceSeriesParams, enabled = true) {
  return useQuery({
    queryKey: mediaBuyingKeys.performanceSeries(performanceKeyParams(seriesRpcArgs(params))),
    queryFn: () => getMetricSeries(params),
    enabled: enabled && isValidRange(params.range),
    placeholderData: keepPreviousData,
  });
}
