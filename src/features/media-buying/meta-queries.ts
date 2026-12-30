import { queryOptions, useQuery } from "@tanstack/react-query";
import { FunctionsHttpError } from "@supabase/supabase-js";
import { supabase } from "@/integrations/supabase/client";
import { isValidRange, type DateRange } from "@/lib/compare-periods";
import {
  canUseMeta,
  isMissingObjectError,
  metaDaysByClient,
  metaSyncAllOutcome,
  metaSyncOutcome,
  toClientMetaStatus,
  toDaySourceRow,
  toMetaAccountOptions,
  toMetaStatusSummary,
} from "./meta-model";
import { mediaBuyingKeys } from "./query-keys";

/**
 * Reads of the Meta connection and day sources. They only add labels and locks
 * to screens that work without them: a missing database object reads as null
 * and callers treat null and errors as "not known", never as an error screen.
 */

type Row = Record<string, unknown>;

/** Rows PostgREST returns per request. */
const PAGE_SIZE = 1000;

/** One client's connection. null = the view is not available (or the client is not visible). */
export async function getClientMetaStatus(clientId: string) {
  const { data, error } = await supabase
    .from("client_meta_status")
    .select("*")
    .eq("client_id", clientId)
    .maybeSingle();
  if (isMissingObjectError(error)) return null;
  if (error) throw error;
  return data ? toClientMetaStatus(data as Row) : null;
}

/** Shared by useClientMetaStatus and the client page's loader. */
export function clientMetaStatusQuery(clientId: string) {
  return queryOptions({
    queryKey: mediaBuyingKeys.metaStatus(clientId),
    queryFn: () => getClientMetaStatus(clientId),
    enabled: Boolean(clientId),
    retry: 1,
  });
}

export function useClientMetaStatus(clientId: string) {
  return useQuery(clientMetaStatusQuery(clientId));
}

async function getDaySources(clientId: string, range: DateRange) {
  const { data, error } = await supabase.rpc("performance_day_sources", {
    p_client_id: clientId,
    p_from: range.from,
    p_to: range.to,
  });
  if (isMissingObjectError(error)) return null;
  if (error) throw error;
  return ((data ?? []) as Row[]).map(toDaySourceRow);
}

/**
 * One client's connection and the source of each day of a period. `days` is
 * null while it is not known, and empty without a request when no Meta day can
 * count (not connected, never synced, wrong currency).
 */
export function useClientDaySources(clientId: string, range: DateRange | null) {
  const statusQuery = useClientMetaStatus(clientId);
  const status = statusQuery.data ?? null;
  const usable = status !== null && canUseMeta(status);
  const daysQuery = useQuery({
    queryKey: mediaBuyingKeys.daySources(clientId, range),
    queryFn: () => getDaySources(clientId, range as DateRange),
    enabled: usable && isValidRange(range),
    retry: 1,
  });
  return { status, days: status && !usable ? [] : (daysQuery.data ?? null) };
}

async function getMetaPeriod(range: DateRange) {
  const { data, error } = await supabase
    .from("client_meta_status")
    .select("client_id, ad_account_id, state, currency, last_success_at");
  if (isMissingObjectError(error)) return null;
  if (error) throw error;
  const statuses = ((data ?? []) as Row[]).map(toMetaStatusSummary);
  if (!statuses.some(canUseMeta)) return metaDaysByClient(statuses, []);

  const page = async (index: number) => {
    const result = await supabase
      .from("meta_imported_days")
      .select("client_id, ad_account_id", index === 0 ? { count: "exact" } : {})
      .gte("day", range.from)
      .lte("day", range.to)
      .order("client_id")
      .order("ad_account_id")
      .order("day")
      .range(index * PAGE_SIZE, (index + 1) * PAGE_SIZE - 1);
    if (result.error) throw result.error;
    return result;
  };
  const first = await page(0);
  const pages = Math.ceil((first.count ?? 0) / PAGE_SIZE);
  const rest = await Promise.all(
    Array.from({ length: Math.max(pages - 1, 0) }, (_, index) => page(index + 1)),
  );
  return metaDaysByClient(
    statuses,
    [first, ...rest].flatMap((result) => result.data ?? []),
  );
}

/** Meta days and last update per client in a period, for the screens with many clients. */
export function useMetaPeriod(range: DateRange) {
  return useQuery({
    queryKey: mediaBuyingKeys.metaPeriod(range),
    queryFn: () => getMetaPeriod(range),
    enabled: isValidRange(range),
    retry: 1,
  });
}

/** Calls the meta-sync Edge Function (admins and managers). Throws an Error to show as it is. */
async function callMetaSync(body?: Record<string, string>): Promise<unknown> {
  const { data, error } = await supabase.functions.invoke("meta-sync", body ? { body } : {});
  if (!error) return data;
  if (error instanceof FunctionsHttpError) {
    const answer = (await (error.context as Response).json().catch(() => null)) as {
      error?: unknown;
    } | null;
    if (typeof answer?.error === "string") throw new Error(answer.error);
  }
  throw new Error("Couldn't reach Meta. Try again in a minute.");
}

/** Reads one client from Meta now. */
export async function syncClientMeta(clientId: string) {
  return metaSyncOutcome(await callMetaSync({ client_id: clientId }), clientId);
}

/** Reads every connected client from Meta now. */
export async function syncAllMeta() {
  const outcome = metaSyncAllOutcome(await callMetaSync());
  if (!outcome) throw new Error("The sync gave an unexpected answer.");
  return outcome;
}

/** Ad accounts to choose from. Asks Meta, so it runs only once the picker is open. */
export function useMetaAccounts(enabled: boolean) {
  return useQuery({
    queryKey: mediaBuyingKeys.metaAccounts(),
    queryFn: async () => {
      const accounts = toMetaAccountOptions(await callMetaSync({ action: "accounts" }));
      if (!accounts) throw new Error("The account list gave an unexpected answer.");
      return accounts;
    },
    enabled,
    retry: false,
  });
}

/** Saves both events; null = the default. Pass the result to runWrite. */
export function setMetaEvents(
  clientId: string,
  events: { lead_action_type: string | null; purchase_action_type: string | null },
) {
  // The generated types miss that both events accept null.
  return supabase.rpc("set_meta_events", {
    p_client_id: clientId,
    p_lead_action_type: events.lead_action_type,
    p_purchase_action_type: events.purchase_action_type,
  } as never);
}
