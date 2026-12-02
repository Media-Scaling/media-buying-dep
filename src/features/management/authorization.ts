import { redirect } from "@tanstack/react-router";
import type { QueryClient } from "@tanstack/react-query";
import { canAccess, canWrite, type Capability } from "./access-control";
import { getSessionAccess } from "./session-access";

type GuardContext = { context: { queryClient: QueryClient } };

/**
 * UI route guard only. Database authorization remains enforced by RLS/RPC policies.
 * `write: true` also turns away read-only roles (viewer), for pages that only create
 * or change data, such as Add client.
 * Reuses the session and profile the /_authenticated guard just checked (C22), so
 * opening a screen makes no extra round trip.
 */
export function requireCapabilityAccess(capability: Capability, options?: { write?: boolean }) {
  return async function capabilityGuard({ context }: GuardContext) {
    const access = await getSessionAccess(context.queryClient);
    if (access.status !== "ok") throw redirect({ to: "/auth" });

    const { profile, profileError } = access;
    const role = profile?.role;
    if (
      profileError ||
      !profile?.is_active ||
      !canAccess(role, capability) ||
      (options?.write && !canWrite(role))
    ) {
      throw redirect({ to: "/dashboard" });
    }
  };
}

export async function requireManagerAccess({ context }: GuardContext) {
  return requireCapabilityAccess("team.manage")({ context });
}
