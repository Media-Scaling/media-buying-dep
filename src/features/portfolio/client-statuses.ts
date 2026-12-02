import { queryOptions, useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import type { Tables } from "@/integrations/supabase/types";
import type { ClientStatus } from "@/lib/am";
import { clientStatusKeys } from "./client-status-keys";

export type ClientStatusColor = "neutral" | "blue" | "amber" | "green" | "red" | "purple";
export type ClientStatusDefinition = Tables<"client_statuses">;

export { clientStatusKeys };

export async function getClientStatuses() {
  const { data, error } = await supabase
    .from("client_statuses")
    .select("*")
    .order("display_order")
    .order("name");
  if (error) throw error;
  return (data ?? []) as ClientStatusDefinition[];
}

/** Shared by useClientStatuses and the route loaders that prefetch it. */
export function clientStatusesQuery() {
  return queryOptions({ queryKey: clientStatusKeys.all, queryFn: getClientStatuses });
}

export function useClientStatuses() {
  return useQuery(clientStatusesQuery());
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
      return "bg-info-soft text-info";
    case "amber":
      return "bg-warning-soft text-warning";
    case "green":
      return "bg-success-soft text-success";
    case "red":
      return "bg-destructive-soft text-destructive";
    case "purple":
      return "bg-violet-soft text-violet";
    default:
      return "bg-grey-soft text-muted-foreground";
  }
}

/** Solid dot of a status (client page header and Details row), same hue as the chip. */
export function clientStatusDot(color: string | null | undefined) {
  switch (color as ClientStatusColor) {
    case "blue":
      return "bg-info";
    case "amber":
      return "bg-warning";
    case "green":
      return "bg-success";
    case "red":
      return "bg-destructive";
    case "purple":
      return "bg-violet";
    default:
      return "bg-grey";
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
