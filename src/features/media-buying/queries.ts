import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import type { ClientPerformanceMonthToDate, PerformanceReport, ReportCampaign } from "@/lib/am";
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

/** Month-to-date performance for every visible client (one row per client). */
export async function getMonthToDatePerformance() {
  const { data, error } = await supabase.from("client_performance_month_to_date").select("*");
  if (error) throw error;
  return (data ?? []) as unknown as ClientPerformanceMonthToDate[];
}

export function useMonthToDatePerformance() {
  return useQuery({
    queryKey: mediaBuyingKeys.monthToDate(),
    queryFn: getMonthToDatePerformance,
  });
}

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
