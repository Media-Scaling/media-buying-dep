import { useQuery, type QueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import type { AmOperationRow, Client, ClientRiskRow, Progress } from "@/lib/am";
import { CLIENT_ACTIVITY_EVENT_TYPES, toClientActivityEvent } from "./assignment-history";
import { portfolioKeys } from "./query-keys";

export async function getClientsData() {
  const [clients, progress] = await Promise.all([
    supabase.from("clients").select("*").order("name"),
    supabase.from("client_progress").select("*"),
  ]);
  if (clients.error) throw clients.error;
  if (progress.error) throw progress.error;

  const progressByClient = new Map<string, Progress>();
  for (const row of (progress.data ?? []) as unknown as Progress[]) {
    progressByClient.set(row.client_id, row);
  }

  return ((clients.data ?? []) as unknown as Client[]).map((client) => ({
    client,
    progress: progressByClient.get(client.id) ?? {
      client_id: client.id,
      total_count: 0,
      done_count: 0,
      current_phase: 1,
      last_checklist_update: null,
    },
  }));
}

export function useClientsData() {
  return useQuery({ queryKey: portfolioKeys.clients(), queryFn: getClientsData });
}

export async function getClient(clientId: string) {
  const { data, error } = await supabase.from("clients").select("*").eq("id", clientId).single();
  if (error) throw error;
  return data as unknown as Client;
}

export function useClient(clientId: string) {
  return useQuery({
    queryKey: portfolioKeys.client(clientId),
    queryFn: () => getClient(clientId),
    enabled: Boolean(clientId),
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
  const { data, error } = await supabase.from("clients").select("slack_channel_id, slack_channel");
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

export async function getClientRiskOverview() {
  const { data, error } = await supabase
    .from("client_risk_overview")
    .select("*")
    .order("risk_score", { ascending: false });
  if (error) throw error;
  return (data ?? []) as unknown as ClientRiskRow[];
}

export function useClientRiskOverview() {
  return useQuery({ queryKey: portfolioKeys.riskOverview(), queryFn: getClientRiskOverview });
}

/** Refreshes database aggregates used by the dashboard and manager operation view. */
export async function invalidatePortfolioOverview(queryClient: QueryClient) {
  await Promise.all([
    queryClient.invalidateQueries({ queryKey: portfolioKeys.riskOverview() }),
    queryClient.invalidateQueries({ queryKey: portfolioKeys.operationOverview() }),
  ]);
}
