import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import type { AccountManager } from "@/lib/am";
import { managementKeys } from "./query-keys";
import { getTeamAccessStatuses } from "@/lib/team.functions";
import { canWrite } from "./access-control";

export async function getCurrentProfile() {
  const { data: auth } = await supabase.auth.getUser();
  const userId = auth.user?.id;
  if (!userId) return null;

  const { data, error } = await supabase.from("profiles").select("*").eq("id", userId).single();
  if (error) throw error;
  return data as unknown as AccountManager;
}

export function useCurrentProfile() {
  return useQuery({
    queryKey: managementKeys.currentProfile(),
    queryFn: getCurrentProfile,
    refetchInterval: 30_000,
    refetchIntervalInBackground: true,
  });
}

/**
 * Single switch for every edit control in the UI: false for the read-only
 * `viewer` role and while the profile is still loading (controls appear once
 * the role is known, never flash for a viewer).
 */
export function useCanWrite() {
  const { data: profile } = useCurrentProfile();
  return canWrite(profile?.role);
}

export async function getAccountManagers() {
  const { data, error } = await supabase
    .from("profiles")
    .select("*")
    .eq("is_active", true)
    .in("role", ["admin", "manager", "account_manager"])
    .order("full_name");
  if (error) throw error;
  return (data ?? []) as unknown as AccountManager[];
}

export function useAccountManagers(enabled = true) {
  return useQuery({
    queryKey: managementKeys.accountManagers(),
    queryFn: getAccountManagers,
    enabled,
  });
}

export async function getTeam() {
  const { data, error } = await supabase.from("profiles").select("*").order("full_name");
  if (error) throw error;
  return (data ?? []) as unknown as AccountManager[];
}

export function useTeam() {
  return useQuery({ queryKey: managementKeys.team(), queryFn: getTeam });
}

export function useTeamAccessStatuses() {
  return useQuery({
    queryKey: managementKeys.teamAccess(),
    queryFn: () => getTeamAccessStatuses(),
  });
}

export type OperationalGroupMembership = {
  profile_id: string;
  group_name: string;
};

export async function getOperationalGroupMemberships() {
  const { data, error } = await supabase
    .from("operational_group_memberships")
    .select("profile_id, operational_groups(name)");
  if (error) throw error;

  return (
    (data ?? []) as unknown as Array<{
      profile_id: string;
      operational_groups: { name: string } | null;
    }>
  ).map((membership) => ({
    profile_id: membership.profile_id,
    group_name: membership.operational_groups?.name ?? "Unnamed group",
  })) as OperationalGroupMembership[];
}

export function useOperationalGroupMemberships() {
  return useQuery({
    queryKey: managementKeys.groupMemberships(),
    queryFn: getOperationalGroupMemberships,
  });
}
