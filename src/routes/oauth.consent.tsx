import { createFileRoute, redirect, useNavigate } from "@tanstack/react-router";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import type { AuthError, OAuthAuthorizationDetails } from "@supabase/supabase-js";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import {
  AuthBrand,
  authCardClass,
  authLeadClass,
  authPageClass,
  authTitleClass,
} from "@/components/auth/auth-brand";
import { getSessionAccess } from "@/features/management/session-access";
import { amDisplayName } from "@/lib/am";
import { parseReturnPath, type AuthExitReason } from "@/lib/auth-access";

/**
 * OAuth consent page of the Supabase OAuth 2.1 server (Claude connector, F14).
 * Supabase sends the user here as /oauth/consent?authorization_id=...; set as the
 * Authorization Path in Authentication > OAuth Server. Outside the app shell.
 *
 * Not signed in: /auth?next=<this URL>, so the authorization_id survives the
 * Google round trip (see startGoogleSignIn). Deactivated or unknown accounts are
 * signed out and sent to /auth with the same reasons as the app shell.
 */
export const Route = createFileRoute("/oauth/consent")({
  ssr: false,
  validateSearch: (search: Record<string, unknown>): { authorization_id?: string } => {
    const id = search["authorization_id"];
    return typeof id === "string" && id.trim() ? { authorization_id: id.trim() } : {};
  },
  beforeLoad: async ({ context, location, search }) => {
    // No id: nothing to sign in for; the page shows the error.
    if (!search.authorization_id) return { profileName: null };

    const next = parseReturnPath(location.href);
    const toAuth = (reason?: AuthExitReason) =>
      redirect({
        to: "/auth",
        search: { ...(reason ? { reason } : {}), ...(next ? { next } : {}) },
      });

    const access = await getSessionAccess(context.queryClient);
    if (access.status === "signed-out") throw toAuth();
    if (access.status === "expired") throw toAuth("session-expired");
    const { profile, profileError } = access;

    if (!profileError && !profile?.is_active) {
      context.queryClient.clear();
      await supabase.auth.signOut({ scope: "local" });
      throw toAuth(profile ? "deactivated" : "access-denied");
    }

    return { profileName: profile ? amDisplayName(profile) : null };
  },
  head: () => ({
    meta: [
      { title: "Authorize access | Media Buying Hub" },
      { name: "description", content: "Allow an app to access Media Buying Hub for you." },
    ],
  }),
  component: OAuthConsentPage,
});

type ConsentState =
  | { status: "loading" }
  | { status: "ready"; details: OAuthAuthorizationDetails }
  | { status: "redirecting" }
  | { status: "error"; message: string };

const INVALID_REQUEST_MESSAGE =
  "This authorization request is invalid or has expired. Go back to Claude and connect the Media Buying Hub again.";

/** Readable message for a failed OAuth server call. */
function consentErrorMessage(error: Pick<AuthError, "status" | "message"> | null) {
  if (!error) return INVALID_REQUEST_MESSAGE;
  if (error.status === 400 || error.status === 404 || error.status === 410) {
    return INVALID_REQUEST_MESSAGE;
  }
  if (/expired|not found|invalid/i.test(error.message ?? "")) return INVALID_REQUEST_MESSAGE;
  return "We couldn't reach the Media Buying Hub sign-in service. Please try again.";
}

/** Host shown under the buttons, so the user sees where they are sent back to. */
function redirectHost(uri: string) {
  try {
    return new URL(uri).host;
  } catch {
    return null;
  }
}

function OAuthConsentPage() {
  const { authorization_id: authorizationId } = Route.useSearch();
  const { profileName } = Route.useRouteContext();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [state, setState] = useState<ConsentState>(() =>
    authorizationId
      ? { status: "loading" }
      : {
          status: "error",
          message:
            "This link is missing its authorization request. Start the connection again from Claude.",
        },
  );
  const [deciding, setDeciding] = useState<"approve" | "deny" | null>(null);
  const [decisionError, setDecisionError] = useState<string | null>(null);

  useEffect(() => {
    if (!authorizationId) return;
    let active = true;

    async function load(id: string) {
      const { data, error } = await supabase.auth.oauth.getAuthorizationDetails(id);
      if (!active) return;
      if (error || !data) {
        setState({ status: "error", message: consentErrorMessage(error) });
        return;
      }
      if (!("authorization_id" in data)) {
        // Already approved before for these scopes: Supabase returns where to go.
        setState({ status: "redirecting" });
        window.location.href = data.redirect_url;
        return;
      }
      setState({ status: "ready", details: data });
    }

    void load(authorizationId);
    return () => {
      active = false;
    };
  }, [authorizationId]);

  async function decide(decision: "approve" | "deny") {
    if (!authorizationId || deciding) return;
    setDeciding(decision);
    setDecisionError(null);
    const call =
      decision === "approve"
        ? supabase.auth.oauth.approveAuthorization(authorizationId, { skipBrowserRedirect: true })
        : supabase.auth.oauth.denyAuthorization(authorizationId, { skipBrowserRedirect: true });
    const { data, error } = await call;
    if (error || !data?.redirect_url) {
      setDeciding(null);
      setDecisionError(consentErrorMessage(error));
      return;
    }
    // Buttons stay disabled while the browser leaves for the app.
    window.location.href = data.redirect_url;
  }

  async function switchAccount() {
    const next = parseReturnPath(`${window.location.pathname}${window.location.search}`);
    await queryClient.cancelQueries();
    queryClient.clear();
    await supabase.auth.signOut({ scope: "local" });
    navigate({ to: "/auth", search: next ? { next } : {}, replace: true });
  }

  return (
    <div className={authPageClass}>
      <div className={authCardClass}>
        <AuthBrand />
        {state.status === "ready" ? (
          <ConsentCard
            details={state.details}
            profileName={profileName}
            deciding={deciding}
            error={decisionError}
            onDecide={(decision) => void decide(decision)}
            onSwitchAccount={() => void switchAccount()}
          />
        ) : state.status === "error" ? (
          <>
            <h1 className={authTitleClass}>Can't authorize</h1>
            <p className="mt-3 text-center text-sm text-destructive" role="alert">
              {state.message}
            </p>
          </>
        ) : (
          <>
            <h1 className={authTitleClass}>Authorize access</h1>
            <p
              className="mt-3 text-center text-sm text-muted-foreground"
              role="status"
              aria-live="polite"
            >
              {state.status === "redirecting" ? "Returning to the app..." : "Loading request..."}
            </p>
          </>
        )}
      </div>
    </div>
  );
}

function ConsentCard({
  details,
  profileName,
  deciding,
  error,
  onDecide,
  onSwitchAccount,
}: {
  details: OAuthAuthorizationDetails;
  profileName: string | null;
  deciding: "approve" | "deny" | null;
  error: string | null;
  onDecide: (decision: "approve" | "deny") => void;
  onSwitchAccount: () => void;
}) {
  const appName = details.client.name?.trim() || "An app";
  const email = details.user.email;
  const showEmail = Boolean(email) && profileName !== email;
  const host = redirectHost(details.redirect_uri);
  const busy = deciding !== null;

  return (
    <>
      <h1 className={authTitleClass}>Allow {appName}?</h1>
      <p className={authLeadClass}>
        {appName} wants to access the Media Buying Hub as{" "}
        <span className="font-semibold text-foreground">{profileName ?? email}</span>
        {showEmail && <span className="block truncate">{email}</span>}
      </p>

      <div className="mt-5 rounded-xl bg-fill px-4 py-3 text-[13px] leading-snug text-foreground">
        It can create clients and update client details, with the same access you have in the Hub.
      </div>

      {error && (
        <p className="mt-4 text-center text-sm text-destructive" role="alert">
          {error}
        </p>
      )}

      <div className="mt-6 grid grid-cols-2 gap-2">
        <Button
          type="button"
          variant="secondary"
          size="lg"
          disabled={busy}
          onClick={() => onDecide("deny")}
        >
          {deciding === "deny" ? "Denying..." : "Deny"}
        </Button>
        <Button type="button" size="lg" disabled={busy} onClick={() => onDecide("approve")}>
          {deciding === "approve" ? "Allowing..." : "Allow"}
        </Button>
      </div>

      {host && (
        <p className="mt-3 text-center text-xs text-muted-foreground">You'll return to {host}.</p>
      )}

      <p className="mt-5 text-center text-xs text-muted-foreground">
        Not you?{" "}
        <button
          type="button"
          disabled={busy}
          onClick={onSwitchAccount}
          className="rounded-sm font-medium text-primary hover:underline focus-visible:ring-[3px] focus-visible:ring-ring focus-visible:outline-none disabled:opacity-50"
        >
          Use another account
        </button>
      </p>
    </>
  );
}
