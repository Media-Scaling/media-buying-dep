import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import type { AdTest, AdTestWithClient } from "../model/test-slot";
import { operationsKeys } from "../query-keys";

export async function getClientTestSlots(clientId: string) {
  const { data, error } = await supabase
    .from("ad_tests")
    .select("*")
    .eq("client_id", clientId)
    .order("created_at", { ascending: false });
  if (error) throw error;
  return (data ?? []) as AdTest[];
}

/** Ad tests of one client. */
export function useClientTestSlots(clientId: string) {
  return useQuery({
    queryKey: operationsKeys.testSlots(clientId),
    queryFn: () => getClientTestSlots(clientId),
    enabled: Boolean(clientId),
  });
}

export async function getTestSlotSummary(): Promise<AdTestWithClient[]> {
  const { data, error } = await supabase
    .from("ad_tests")
    .select("*, clients(name)")
    .order("created_at", { ascending: false });
  if (error) throw error;
  return (data ?? []).map(({ clients, ...test }) => ({
    ...test,
    client_name: clients?.name ?? "—",
  }));
}

/** Every visible ad test with its client name. */
export function useTestSlotSummary() {
  return useQuery({ queryKey: operationsKeys.testSlotSummary(), queryFn: getTestSlotSummary });
}
