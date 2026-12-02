import type { QueryClient } from "@tanstack/react-query";
import type { Session, User } from "@supabase/supabase-js";
import { supabase } from "@/integrations/supabase/client";
import type { AccountManager } from "@/lib/am";
import { managementKeys } from "./query-keys";
import { sessionCacheDecision } from "./session-access-model";

/**
 * How long the route guards reuse a checked session and profile (C22).
 * Before this, every navigation made four serial round trips to Supabase
 * (us-east-1) before the screen opened. Database access is still enforced by
 * RLS on every query; this only decides which screens the UI opens.
 */
export const SESSION_ACCESS_STALE_MS = 60_000;

/** The signed-in user's full profile row (same shape as useCurrentProfile). */
export type SessionProfile = AccountManager;

export type SessionAccess =
  | { status: "signed-out" }
  | { status: "expired" }
  | { status: "ok"; user: User; profile: SessionProfile | null; profileError: boolean };

type CheckedSession = Extract<SessionAccess, { status: "ok" }>;

export function sessionAccessKey(userId: string) {
  return ["session-access", userId] as const;
}

class SessionRejectedError extends Error {}

/**
 * Verifies the stored session and reads the profile, in parallel (one round
 * trip). getClaims() checks the JWT signature locally against the project's
 * JWKS (ES256), so after the first JWKS fetch it makes no network call; an
 * invalid or expired token is a rejected session, as getUser() was before.
 */
async function checkSession(session: Session): Promise<CheckedSession> {
  const userId = session.user.id;
  const [claimsResult, profileResult] = await Promise.all([
    supabase.auth.getClaims(),
    supabase.from("profiles").select("*").eq("id", userId).maybeSingle(),
  ]);

  // Thrown, not returned, so a rejected session is never cached.
  if (claimsResult.error || claimsResult.data?.claims.sub !== userId) {
    throw new SessionRejectedError("Session rejected");
  }

  const { data: row, error: profileError } = profileResult;
  return {
    status: "ok",
    user: session.user,
    profile: row
      ? ({ ...row, is_active: Boolean(row.is_active) } as unknown as SessionProfile)
      : null,
    profileError: Boolean(profileError),
  };
}

/** Runs the check, caches a good result and shares the profile with useCurrentProfile. */
async function refreshSessionAccess(
  queryClient: QueryClient,
  session: Session,
): Promise<SessionAccess> {
  const queryKey = sessionAccessKey(session.user.id);
  try {
    const access = await queryClient.fetchQuery({
      queryKey,
      queryFn: () => checkSession(session),
      staleTime: 0,
      // Guards are not observers; keep the result until sign-out clears the cache.
      gcTime: Infinity,
      retry: false,
    });
    if (access.profileError) {
      // A failed profile read is not kept: the next navigation asks again.
      queryClient.removeQueries({ queryKey, exact: true });
    } else if (access.profile) {
      // The app shell reads the same row; seeding it saves a second profile read.
      // A deactivated profile here makes AuthedLayout sign the user out.
      queryClient.setQueryData(managementKeys.currentProfile(), access.profile);
    }
    return access;
  } catch {
    queryClient.removeQueries({ queryKey, exact: true });
    return { status: "expired" };
  }
}

/**
 * The signed-in user and their profile for the route guards. The stored
 * session is read locally on every call, and the cache is keyed by user id, so
 * switching accounts never reuses another user's result.
 *
 * Stale-while-revalidate: once a check is cached, guards return it at once and
 * refresh it in the background when older than SESSION_ACCESS_STALE_MS, so
 * navigation never waits on the server. Only the first check (cold load, new
 * user, or after a failed check) is awaited. A background check that finds the
 * session rejected drops the cache, so the next navigation waits and
 * redirects; a deactivated profile is seeded into useCurrentProfile, whose
 * effect in AuthedLayout signs the user out.
 */
export async function getSessionAccess(queryClient: QueryClient): Promise<SessionAccess> {
  const { data: stored, error: storedError } = await supabase.auth.getSession();
  if (!stored.session) return { status: storedError ? "expired" : "signed-out" };
  const session = stored.session;

  const queryKey = sessionAccessKey(session.user.id);
  const state = queryClient.getQueryState<CheckedSession>(queryKey);
  const cached = state?.data;
  const decision = sessionCacheDecision(
    state && {
      hasData: cached !== undefined,
      dataUpdatedAt: state.dataUpdatedAt,
      isInvalidated: state.isInvalidated,
    },
    Date.now(),
    SESSION_ACCESS_STALE_MS,
  );

  if (cached && decision !== "await") {
    if (decision === "cached-and-refresh") void refreshSessionAccess(queryClient, session);
    return cached;
  }
  return refreshSessionAccess(queryClient, session);
}
