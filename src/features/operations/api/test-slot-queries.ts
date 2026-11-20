import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { normalizeReportingGeos } from "../model/reporting-geos";
import type { TestSlot, TestSlotSummaryRow } from "../model/test-slot";
import { operationsKeys } from "../query-keys";

export async function getClientTestSlots(clientId: string) {
  const { data, error } = await supabase
    .from("client_test_slots")
    .select("*")
    .eq("client_id", clientId)
    .order("slot_number");
  if (error) throw error;
  return (data ?? []) as unknown as TestSlot[];
}

export function useClientTestSlots(clientId: string) {
  return useQuery({
    queryKey: operationsKeys.testSlots(clientId),
    queryFn: () => getClientTestSlots(clientId),
    enabled: Boolean(clientId),
  });
}

export async function getReportingGeos() {
  const { data, error } = await supabase
    .from("reporting_geos")
    .select("*")
    .eq("is_active", true)
    .order("sort_order")
    .order("code");
  if (error) throw error;
  return normalizeReportingGeos(data ?? []);
}

export function useReportingGeos() {
  return useQuery({
    queryKey: operationsKeys.reportingGeos(),
    queryFn: getReportingGeos,
  });
}

export async function getTestSlotSummary() {
  const { data, error } = await supabase.from("client_test_slot_summary").select("*");
  if (error) throw error;
  return (data ?? []) as unknown as TestSlotSummaryRow[];
}

export function useTestSlotSummary() {
  return useQuery({ queryKey: operationsKeys.testSlotSummary(), queryFn: getTestSlotSummary });
}
