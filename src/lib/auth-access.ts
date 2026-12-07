export const AUTH_EXIT_REASONS = ["deactivated", "access-denied", "session-expired"] as const;

export type AuthExitReason = (typeof AUTH_EXIT_REASONS)[number];

export function parseAuthExitReason(value: unknown): AuthExitReason | undefined {
  return AUTH_EXIT_REASONS.find((reason) => reason === value);
}

export const authExitMessage: Record<AuthExitReason, string> = {
  deactivated: "Your account has been deactivated. Contact a manager to restore access.",
  "access-denied": "Your account is not authorized to access this workspace.",
  "session-expired": "Your session has expired. Sign in again to continue.",
};

export function signInErrorMessage(message: string) {
  return /banned|disabled|deactivated/i.test(message) ? authExitMessage.deactivated : message;
}

export const GOOGLE_DISABLED_MESSAGE =
  "Google sign-in isn't turned on yet. Use your email and password, or ask an admin to enable it.";

export type OAuthCallbackParams = {
  error: string | null;
  errorCode: string | null;
  errorDescription: string | null;
  /** PKCE authorization code, when the client uses the PKCE flow. */
  code: string | null;
};

/** Reads an OAuth redirect: Supabase puts errors in the query or in the hash. */
export function parseOAuthCallback(href: string): OAuthCallbackParams {
  const url = new URL(href);
  const hash = new URLSearchParams(url.hash.replace(/^#/, ""));
  const read = (key: string) => url.searchParams.get(key) || hash.get(key) || null;
  return {
    error: read("error"),
    errorCode: read("error_code"),
    errorDescription: read("error_description"),
    code: url.searchParams.get("code"),
  };
}

export function hasOAuthError(params: OAuthCallbackParams) {
  return Boolean(params.error || params.errorCode || params.errorDescription);
}

/** Human message for a failed Google sign-in (wrong domain, provider off, cancelled). */
export function oauthErrorMessage(params: Pick<OAuthCallbackParams, "error" | "errorDescription">) {
  const description = params.errorDescription?.replace(/\+/g, " ").trim() ?? "";
  if (/mediascaling\.com/i.test(description)) return description;
  if (/provider is not enabled|unsupported provider/i.test(description)) {
    return GOOGLE_DISABLED_MESSAGE;
  }
  if (params.error === "access_denied" && !description) {
    return "Google sign-in was cancelled. Try again when you're ready.";
  }
  if (/banned|disabled|deactivated/i.test(description)) return authExitMessage.deactivated;
  return description || "Google sign-in didn't complete. Please try again.";
}

/**
 * Where to go after sign-in, from a `next` value (search param or session storage).
 * Only same-origin paths are kept ("/oauth/consent?authorization_id=..."); anything
 * else (full URLs, "//host", "/\host", non-strings) is dropped so sign-in can't be
 * used as an open redirect.
 */
export function parseReturnPath(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const raw = value.trim();
  if (!raw.startsWith("/") || raw.startsWith("//") || raw.startsWith("/\\")) return undefined;
  try {
    const base = "https://return.invalid";
    const url = new URL(raw, base);
    if (url.origin !== base) return undefined;
    // The sign-in screens themselves are never a destination.
    if (url.pathname === "/auth" || url.pathname.startsWith("/auth/")) return undefined;
    return `${url.pathname}${url.search}${url.hash}`;
  } catch {
    return undefined;
  }
}
