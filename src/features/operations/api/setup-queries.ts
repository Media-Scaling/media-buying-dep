import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import type { SetupCheck, SetupSummaryRow } from "../model/setup";
import { operationsKeys } from "../query-keys";

export async function getClientSetupChecks(clientId: string) {
  const { data, error } = await supabase
    .from("client_setup_checks")
    .select("*")
    .eq("client_id", clientId);
  if (error) throw error;
  return (data ?? []) as unknown as SetupCheck[];
}

export function useClientSetupChecks(clientId: string) {
  return useQuery({
    queryKey: operationsKeys.setupChecks(clientId),
    queryFn: () => getClientSetupChecks(clientId),
    enabled: Boolean(clientId),
  });
}

export async function getSetupSummary() {
  const { data, error } = await supabase.from("client_setup_summary").select("*");
  if (error) throw error;
  return (data ?? []) as unknown as SetupSummaryRow[];
}

export function useSetupSummary() {
  return useQuery({ queryKey: operationsKeys.setupSummary(), queryFn: getSetupSummary });
}
