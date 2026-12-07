import { queryOptions, useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import type { AccountManager } from "@/lib/am";
import { managementKeys } from "./query-keys";
import { getTeamAccessStatuses } from "@/lib/team.functions";
import { MEDIA_BUYER_ROLES, canCreateClient, canWrite } from "./access-control";

export async function getCurrentProfile() {
  // Local session read (no network); the /_authenticated guard validates the
  // session with the server, and RLS scopes the profile read (C22).
  const { data: auth } = await supabase.auth.getSession();
  const userId = auth.session?.user.id;
  if (!userId) return null;

  const { data, error } = await supabase.from("profiles").select("*").eq("id", userId).single();
  if (error) throw error;
  return data as unknown as AccountManager;
}

/**
 * The signed-in user's profile. The route guard seeds it on load (C22), so the
 * app shell does not read it again. Polled every 2 minutes while the tab is
 * visible so a deactivation still signs the user out; also refetched on focus
 * once stale.
 */
export function useCurrentProfile() {
  return useQuery({
    queryKey: managementKeys.currentProfile(),
    queryFn: getCurrentProfile,
    refetchInterval: 120_000,
    refetchIntervalInBackground: false,
  });
}

/**
 * Switch for every client-data edit control (stage, status, requirements, assets,
 * reports, ad tests): true for admins, managers and Media Buyers; false for
 * Client Partners, viewers and while the profile is still loading (controls
 * appear once the role is known, never flash). See access-control.ts.
 */
export function useCanWrite() {
  const { data: profile } = useCurrentProfile();
  return canWrite(profile?.role);
}

/** Active people who can be a client's Media Buyer. */
/** Whether the signed-in user may add a client (Client Partners included). */
export function useCanCreateClient() {
  const { data: profile } = useCurrentProfile();
  return canCreateClient(profile?.role);
}

/** Active people who can be a client's Media Buyer. */
export async function getAccountManagers() {
  const { data, error } = await supabase
    .from("profiles")
    .select("*")
    .eq("is_active", true)
    .in("role", MEDIA_BUYER_ROLES)
    .order("full_name");
  if (error) throw error;
  return (data ?? []) as unknown as AccountManager[];
}

/** Shared by useAccountManagers and the route loaders that prefetch it. */
export function accountManagersQuery() {
  return queryOptions({ queryKey: managementKeys.accountManagers(), queryFn: getAccountManagers });
}

export function useAccountManagers(enabled = true) {
  return useQuery({ ...accountManagersQuery(), enabled });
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
