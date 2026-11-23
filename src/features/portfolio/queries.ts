import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import type { AmOperationRow } from "@/lib/am";
import { CLIENT_ACTIVITY_EVENT_TYPES, toClientActivityEvent } from "./assignment-history";
import {
  clientFromOverview,
  toClientOverviewRow,
  type ClientOverviewRow,
  type PortfolioMonthToDate,
} from "./client-overview";
import { portfolioKeys } from "./query-keys";
import { mediaBuyingKeys } from "../media-buying/query-keys";
import { isValidRange } from "@/lib/compare-periods";
import {
  performanceKeyParams,
  pipelineRpcArgs,
  toPipelineSeriesPoint,
  type PipelineSeriesParams,
} from "../media-buying/performance-model";

/** Every visible client from the canonical view, ordered by name. */
export async function getClientOverview() {
  const { data, error } = await supabase.from("client_overview").select("*").order("name");
  if (error) throw error;
  return (data ?? []).map((row) => toClientOverviewRow(row as Record<string, unknown>));
}

/** Rows of client_overview: the source of every client indicator on every screen. */
export function useClientOverview() {
  return useQuery({ queryKey: portfolioKeys.overview(), queryFn: getClientOverview });
}

/**
 * Client list shape used by screens that edit or filter client fields:
 * `client` is the editable record, `overview` carries the derived indicators.
 * Same query (and cache entry) as useClientOverview.
 */
export function useClientsData() {
  return useQuery({
    queryKey: portfolioKeys.overview(),
    queryFn: getClientOverview,
    select: (rows: ClientOverviewRow[]) =>
      rows.map((overview) => ({ client: clientFromOverview(overview), overview })),
  });
}

export async function getClientOverviewRow(clientId: string) {
  const { data, error } = await supabase
    .from("client_overview")
    .select("*")
    .eq("client_id", clientId)
    .single();
  if (error) throw error;
  return toClientOverviewRow(data as Record<string, unknown>);
}

/** One client's indicators (stage, assets, tests, last update) for the client page. */
export function useClientOverviewRow(clientId: string) {
  return useQuery({
    queryKey: portfolioKeys.client(clientId),
    queryFn: () => getClientOverviewRow(clientId),
    enabled: Boolean(clientId),
  });
}

/** One client's editable record. Shares the cache entry with useClientOverviewRow. */
export function useClient(clientId: string) {
  return useQuery({
    queryKey: portfolioKeys.client(clientId),
    queryFn: () => getClientOverviewRow(clientId),
    enabled: Boolean(clientId),
    select: clientFromOverview,
  });
}

export async function getClientAssignmentHistory(clientId: string) {
  const { data, error } = await supabase
    .from("activity_events")
    .select("id,event_type,actor_id,payload,created_at")
    .eq("client_id", clientId)
    .in("event_type", [...CLIENT_ACTIVITY_EVENT_TYPES])
    .order("created_at", { ascending: false });
  if (error) throw error;

  return (data ?? []).flatMap((row) => {
    const event = toClientActivityEvent(row);
    return event ? [event] : [];
  });
}

export function useClientAssignmentHistory(clientId: string) {
  return useQuery({
    queryKey: portfolioKeys.assignmentHistory(clientId),
    queryFn: () => getClientAssignmentHistory(clientId),
    enabled: Boolean(clientId),
  });
}

export async function getClientImportIdentities() {
  const { data, error } = await supabase.from("clients").select("name, business");
  if (error) throw error;
  return data ?? [];
}

export function useClientImportIdentities() {
  return useQuery({
    queryKey: portfolioKeys.importIdentities(),
    queryFn: getClientImportIdentities,
  });
}

export async function getAmOperationOverview() {
  const { data, error } = await supabase.from("am_operation_overview").select("*");
  if (error) throw error;
  return (data ?? []) as unknown as AmOperationRow[];
}

export function useAmOperationOverview(enabled = true) {
  return useQuery({
    queryKey: portfolioKeys.operationOverview(),
    queryFn: getAmOperationOverview,
    enabled,
  });
}

/** Portfolio month-to-date totals over active clients (Reports summary). */
export async function getPortfolioMonthToDate(): Promise<PortfolioMonthToDate> {
  const { data, error } = await supabase
    .from("portfolio_performance_month_to_date")
    .select("*")
    .single();
  if (error) throw error;
  const number = (value: unknown) => (value === null || value === undefined ? null : Number(value));
  return {
    window_start: data.window_start ?? "",
    window_end: data.window_end ?? "",
    active_clients: data.active_clients ?? 0,
    clients_with_data: data.clients_with_data ?? 0,
    spend: number(data.spend) ?? 0,
    impressions: number(data.impressions) ?? 0,
    clicks: number(data.clicks) ?? 0,
    leads: number(data.leads) ?? 0,
    booked_calls: number(data.booked_calls) ?? 0,
    ctr: number(data.ctr),
    cpc: number(data.cpc),
    cpl: number(data.cpl),
    cost_per_booked_call: number(data.cost_per_booked_call),
    page_views: number(data.page_views),
    sales: number(data.sales),
    revenue: number(data.revenue),
    connect_rate: number(data.connect_rate),
    cost_per_sale: number(data.cost_per_sale),
    roas: number(data.roas),
  };
}

export function usePortfolioMonthToDate() {
  return useQuery({
    queryKey: mediaBuyingKeys.portfolioMonthToDate(),
    queryFn: getPortfolioMonthToDate,
  });
}

/**
 * Pipeline counts per day (In pipeline, Building, Onboarding, Ads live, Paused,
 * churned, VSLs recorded, per-stage counts) from client_daily_snapshots.
 * Days before the first snapshot or after today have has_data = false.
 */
export async function getPipelineSeries(params: PipelineSeriesParams) {
  const { data, error } = await supabase.rpc("pipeline_series", pipelineRpcArgs(params));
  if (error) throw error;
  return ((data ?? []) as Record<string, unknown>[]).map(toPipelineSeriesPoint);
}

export function usePipelineSeries(params: PipelineSeriesParams, enabled = true) {
  return useQuery({
    queryKey: portfolioKeys.pipelineSeries(performanceKeyParams(pipelineRpcArgs(params))),
    queryFn: () => getPipelineSeries(params),
    enabled: enabled && isValidRange(params.range),
    placeholderData: keepPreviousData,
  });
}
