import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { summarizeAssets, type SetupCheck } from "../model/setup";
import { operationsKeys } from "../query-keys";

/** The 9 asset rows of one client (table client_assets). */
export async function getClientSetupChecks(clientId: string) {
  const { data, error } = await supabase
    .from("client_assets")
    .select("*")
    .eq("client_id", clientId)
    .order("asset");
  if (error) throw error;
  return (data ?? []) as SetupCheck[];
}

export function useClientSetupChecks(clientId: string) {
  return useQuery({
    queryKey: operationsKeys.setupChecks(clientId),
    queryFn: () => getClientSetupChecks(clientId),
    enabled: Boolean(clientId),
  });
}

/** One row per visible client with the status of each asset. */
export async function getSetupSummary() {
  const { data, error } = await supabase.from("client_assets").select("*");
  if (error) throw error;
  return summarizeAssets((data ?? []) as SetupCheck[]);
}

export function useSetupSummary() {
  return useQuery({ queryKey: operationsKeys.setupSummary(), queryFn: getSetupSummary });
}
