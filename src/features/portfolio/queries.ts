import {
  keepPreviousData,
  queryOptions,
  useQuery,
  useQueryClient,
  type QueryClient,
} from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import type { AmOperationRow } from "@/lib/am";
import { CLIENT_ACTIVITY_EVENT_TYPES, toClientActivityEvent } from "./assignment-history";
import { clientFromOverview, toClientOverviewRow, type ClientOverviewRow } from "./client-overview";
import { toOverdueLaunch } from "./launch-model";
import { portfolioKeys } from "./query-keys";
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

/** Shared by the client_overview hooks and the route loaders that prefetch it. */
export function clientOverviewQuery() {
  return queryOptions({ queryKey: portfolioKeys.overview(), queryFn: getClientOverview });
}

/** Rows of client_overview: the source of every client indicator on every screen. */
export function useClientOverview() {
  return useQuery(clientOverviewQuery());
}

/**
 * Client list shape used by screens that edit or filter client fields:
 * `client` is the editable record, `overview` carries the derived indicators.
 * Same query (and cache entry) as useClientOverview.
 */
export function useClientsData() {
  return useQuery({
    ...clientOverviewQuery(),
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

/**
 * One client's row (C22). When the client_overview list is already cached
 * (Today, Pipeline, Clients), the page starts from that row at once, dated
 * like the list, and revalidates in the background once it is stale, instead
 * of waiting a round trip for the same data.
 */
export function clientOverviewRowQuery(queryClient: QueryClient, clientId: string) {
  return queryOptions({
    queryKey: portfolioKeys.client(clientId),
    queryFn: () => getClientOverviewRow(clientId),
    enabled: Boolean(clientId),
    initialData: () =>
      queryClient
        .getQueryData<ClientOverviewRow[]>(portfolioKeys.overview())
        ?.find((row) => row.client_id === clientId),
    initialDataUpdatedAt: () => queryClient.getQueryState(portfolioKeys.overview())?.dataUpdatedAt,
  });
}

/** One client's indicators (stage, assets, tests, last update) for the client page. */
export function useClientOverviewRow(clientId: string) {
  const queryClient = useQueryClient();
  return useQuery(clientOverviewRowQuery(queryClient, clientId));
}

/** One client's editable record. Shares the cache entry with useClientOverviewRow. */
export function useClient(clientId: string) {
  const queryClient = useQueryClient();
  return useQuery({ ...clientOverviewRowQuery(queryClient, clientId), select: clientFromOverview });
}

/**
 * The signed-in user's overdue launches (public.my_overdue_launches, 0024). The
 * database keeps only clients whose Media Buyer is this user, still overdue and
 * not paused or churned; everyone else gets no rows. Computed on read, so there
 * is no read state: an item goes away when the client launches or the date moves.
 */
export async function getOverdueLaunches() {
  const { data, error } = await supabase
    .from("my_overdue_launches")
    .select("*")
    .order("days_overdue", { ascending: false })
    .order("name");
  if (error) throw error;
  return (data ?? []).flatMap((row) => {
    const item = toOverdueLaunch(row);
    return item ? [item] : [];
  });
}

/** Bell items: polled like the unread count (every minute while visible, on focus once stale). */
export function useOverdueLaunches() {
  return useQuery({
    queryKey: portfolioKeys.overdueLaunches(),
    queryFn: getOverdueLaunches,
    refetchInterval: 60_000,
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: true,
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
