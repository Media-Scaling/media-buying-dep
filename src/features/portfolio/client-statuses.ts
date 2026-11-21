import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import type { Tables } from "@/integrations/supabase/types";
import type { ClientStatus } from "@/lib/am";

export type ClientStatusColor = "neutral" | "blue" | "amber" | "green" | "red" | "purple";
export type ClientStatusDefinition = Tables<"client_statuses">;

export const clientStatusKeys = {
  all: ["client-statuses"] as const,
};

export async function getClientStatuses() {
  const { data, error } = await supabase
    .from("client_statuses")
    .select("*")
    .order("display_order")
    .order("name");
  if (error) throw error;
  return (data ?? []) as ClientStatusDefinition[];
}

export function useClientStatuses() {
  return useQuery({ queryKey: clientStatusKeys.all, queryFn: getClientStatuses });
}

export function activeClientStatuses(statuses: ClientStatusDefinition[] | undefined) {
  return (statuses ?? []).filter((status) => status.is_active);
}

export function clientStatusFor(
  statuses: ClientStatusDefinition[] | undefined,
  statusId: string | null | undefined,
  behavior?: ClientStatus,
) {
  return (
    (statuses ?? []).find((status) => status.id === statusId) ??
    (statuses ?? []).find((status) => status.is_default && status.behavior === behavior) ??
    null
  );
}

export function clientStatusTone(color: string | null | undefined) {
  switch (color as ClientStatusColor) {
    case "blue":
      return "bg-primary-soft text-primary";
    case "amber":
      return "bg-warning-soft text-warning";
    case "green":
      return "bg-success-soft text-success";
    case "red":
      return "bg-destructive-soft text-destructive";
    case "purple":
      return "bg-purple-100 text-purple-700";
    default:
      return "bg-muted text-muted-foreground";
  }
}

export const CLIENT_STATUS_BEHAVIORS: Array<{ value: ClientStatus; label: string }> = [
  { value: "Active", label: "Active — ads work in progress" },
  { value: "Onboarding", label: "Onboarding — being onboarded" },
  { value: "Paused", label: "Paused — inactive, work on hold" },
  { value: "Churn", label: "Churn — inactive, client left" },
];

export const CLIENT_STATUS_COLORS: Array<{ value: ClientStatusColor; label: string }> = [
  { value: "neutral", label: "Neutral" },
  { value: "blue", label: "Blue" },
  { value: "amber", label: "Amber" },
  { value: "green", label: "Green" },
  { value: "red", label: "Red" },
  { value: "purple", label: "Purple" },
];
