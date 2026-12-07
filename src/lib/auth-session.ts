import { supabase } from "@/integrations/supabase/client";
import {
  GOOGLE_DISABLED_MESSAGE,
  authExitMessage,
  oauthErrorMessage,
  parseReturnPath,
} from "@/lib/auth-access";

export type ProfileAccess = "ok" | "deactivated" | "access-denied" | "error";

/**
 * Checks the signed-in user's profile. Anything but an active profile signs the
 * browser out locally, so a blocked account never lands in the app.
 */
export async function verifyProfileAccess(userId: string): Promise<ProfileAccess> {
  const { data: profile, error } = await supabase
    .from("profiles")
    .select("is_active")
    .eq("id", userId)
    .maybeSingle();
  if (error) return "error";
  if (profile?.is_active) return "ok";
  await supabase.auth.signOut({ scope: "local" });
  return profile ? "deactivated" : "access-denied";
}

export function profileAccessMessage(access: Exclude<ProfileAccess, "ok">) {
  if (access === "error") return "We couldn't verify your account access. Please try again.";
  return authExitMessage[access];
}

/**
 * True when the Supabase project reports the Google provider as off. Network or
 * parsing problems return false so the normal redirect (and its own error) still runs.
 */
async function googleProviderDisabled() {
  const url = import.meta.env["VITE_SUPABASE_URL"];
  const key = import.meta.env["VITE_SUPABASE_PUBLISHABLE_KEY"];
  if (!url || !key) return false;
  try {
    const response = await fetch(`${url}/auth/v1/settings`, { headers: { apikey: key } });
    if (!response.ok) return false;
    const settings = (await response.json()) as { external?: Record<string, boolean> };
    return settings.external?.["google"] === false;
  } catch {
    return false;
  }
}

const RETURN_PATH_KEY = "ms-auth.return-path.v1";

/**
 * Keeps the page to open after a Google sign-in (e.g. the OAuth consent page with
 * its authorization_id). Session storage survives the same-tab trip to Google and
 * back, and keeps /auth/callback a fixed redirect URL in the Supabase allow list.
 */
export function rememberReturnPath(path: string | undefined) {
  try {
    if (path) window.sessionStorage.setItem(RETURN_PATH_KEY, path);
    else window.sessionStorage.removeItem(RETURN_PATH_KEY);
  } catch {
    // Without storage, sign-in still works and lands on Today.
  }
}

/** The stored return path, if any (validated again on read). */
export function readReturnPath(): string | undefined {
  try {
    return parseReturnPath(window.sessionStorage.getItem(RETURN_PATH_KEY));
  } catch {
    return undefined;
  }
}

/**
 * Sends the browser to Google (hinting @mediascaling.com accounts). Returns an
 * error message when the redirect can't start; on success the page navigates away.
 * `returnPath` is where /auth/callback goes once the session is ready.
 */
export async function startGoogleSignIn(returnPath?: string): Promise<string | null> {
  if (await googleProviderDisabled()) return GOOGLE_DISABLED_MESSAGE;
  rememberReturnPath(returnPath);

  const { error } = await supabase.auth.signInWithOAuth({
    provider: "google",
    options: {
      redirectTo: `${window.location.origin}/auth/callback`,
      queryParams: { hd: "mediascaling.com", prompt: "select_account" },
    },
  });
  if (!error) return null;
  return oauthErrorMessage({ error: error.name, errorDescription: error.message });
}
