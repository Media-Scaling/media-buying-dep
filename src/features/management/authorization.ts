import { redirect } from "@tanstack/react-router";
import { supabase } from "@/integrations/supabase/client";
import type { UserRole } from "@/lib/am";
import { canAccess, canWrite, type Capability } from "./access-control";

/**
 * UI route guard only. Database authorization remains enforced by RLS/RPC policies.
 * `write: true` also turns away read-only roles (viewer), for pages that only create
 * or change data, such as Add client.
 */
export function requireCapabilityAccess(capability: Capability, options?: { write?: boolean }) {
  return async function capabilityGuard() {
    const { data: auth } = await supabase.auth.getUser();
    const userId = auth.user?.id;
    if (!userId) throw redirect({ to: "/auth" });

    const { data, error } = await supabase
      .from("profiles")
      .select("role, is_active")
      .eq("id", userId)
      .single();

    const role = data?.role as UserRole | undefined;
    if (
      error ||
      !data?.is_active ||
      !canAccess(role, capability) ||
      (options?.write && !canWrite(role))
    ) {
      throw redirect({ to: "/dashboard" });
    }
  };
}

export async function requireManagerAccess() {
  const { data: auth } = await supabase.auth.getUser();
  const userId = auth.user?.id;
  if (!userId) throw redirect({ to: "/auth" });

  const { data, error } = await supabase
    .from("profiles")
    .select("role, is_active")
    .eq("id", userId)
    .single();

  if (error || !data?.is_active || !canAccess(data.role as UserRole, "team.manage")) {
    throw redirect({ to: "/dashboard" });
  }
}
