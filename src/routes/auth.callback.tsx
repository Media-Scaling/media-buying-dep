import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { hasOAuthError, oauthErrorMessage, parseOAuthCallback } from "@/lib/auth-access";
import { profileAccessMessage, verifyProfileAccess } from "@/lib/auth-session";

export const Route = createFileRoute("/auth/callback")({
  ssr: false,
  head: () => ({
    meta: [
      { title: "Signing in | Media Buying Hub" },
      { name: "description", content: "Finishing Google sign-in for Media Buying Hub." },
    ],
  }),
  component: AuthCallbackPage,
});

/**
 * Landing page of the Google redirect. The Supabase client (implicit flow) reads
 * the tokens from the hash on start; this page waits for that session, checks the
 * profile and goes to the app. Errors (wrong domain, provider off, cancelled) are
 * shown here with a way back, never sent around in a redirect loop.
 */
function AuthCallbackPage() {
  const navigate = useNavigate();
  // Read the URL before anything else touches it.
  const [callback] = useState(() => parseOAuthCallback(window.location.href));
  const [error, setError] = useState<string | null>(() =>
    hasOAuthError(callback) ? oauthErrorMessage(callback) : null,
  );

  useEffect(() => {
    let active = true;

    if (hasOAuthError(callback)) {
      // Drop the error from the address bar; the message stays on screen.
      window.history.replaceState(window.history.state, "", "/auth/callback");
      return;
    }

    async function finish() {
      let { data, error: sessionError } = await supabase.auth.getSession();
      if (!data.session && callback.code) {
        const exchanged = await supabase.auth.exchangeCodeForSession(callback.code);
        data = { session: exchanged.data.session };
        sessionError = exchanged.error;
      }
      if (!active) return;

      const session = data.session;
      if (!session) {
        setError(
          sessionError
            ? oauthErrorMessage({
                error: sessionError.name,
                errorDescription: sessionError.message,
              })
            : "Google sign-in didn't complete. Please try again.",
        );
        return;
      }

      const access = await verifyProfileAccess(session.user.id);
      if (!active) return;
      if (access !== "ok") {
        setError(profileAccessMessage(access));
        return;
      }
      navigate({ to: "/dashboard", replace: true });
    }

    void finish();
    return () => {
      active = false;
    };
  }, [callback, navigate]);

  return (
    <div className="flex min-h-screen items-center justify-center bg-muted/40 px-4">
      <div className="w-full max-w-sm rounded-lg border border-border bg-card p-6 shadow-sm">
        <h1 className="text-lg font-semibold tracking-tight">Media Buying Hub</h1>
        {error ? (
          <>
            <p className="mt-4 text-sm text-destructive" role="alert">
              {error}
            </p>
            <Button asChild className="mt-6 w-full">
              <Link to="/auth" replace>
                Back to sign in
              </Link>
            </Button>
          </>
        ) : (
          <p className="mt-4 text-sm text-muted-foreground" role="status" aria-live="polite">
            Signing you in with Google...
          </p>
        )}
      </div>
    </div>
  );
}
