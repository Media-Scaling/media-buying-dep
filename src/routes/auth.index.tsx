import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useCallback, useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  AuthBrand,
  authCardClass,
  authLeadClass,
  authPageClass,
  authTitleClass,
} from "@/components/auth/auth-brand";
import {
  authExitMessage,
  parseAuthExitReason,
  parseReturnPath,
  signInErrorMessage,
  type AuthExitReason,
} from "@/lib/auth-access";
import { profileAccessMessage, startGoogleSignIn, verifyProfileAccess } from "@/lib/auth-session";

export const Route = createFileRoute("/auth/")({
  ssr: false,
  validateSearch: (search: Record<string, unknown>): { reason?: AuthExitReason; next?: string } => {
    const reason = parseAuthExitReason(search["reason"]);
    // Page to open after sign-in, e.g. the OAuth consent page (same-origin paths only).
    const next = parseReturnPath(search["next"]);
    return { ...(reason ? { reason } : {}), ...(next ? { next } : {}) };
  },
  head: () => ({
    meta: [
      { title: "Sign in | Media Buying Hub" },
      {
        name: "description",
        content:
          "Internal access to Media Buying Hub, the client portfolio and onboarding management tool.",
      },
      { property: "og:title", content: "Sign in | Media Buying Hub" },
      { property: "og:description", content: "Internal access to Media Buying Hub." },
    ],
  }),
  component: AuthPage,
});

function AuthPage() {
  const navigate = useNavigate();
  const { reason, next } = Route.useSearch();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [googleLoading, setGoogleLoading] = useState(false);

  // After sign-in: the page that sent the user here (e.g. OAuth consent), else Today.
  const goAfterSignIn = useCallback(() => {
    if (next) navigate({ href: next, replace: true });
    else navigate({ to: "/today", replace: true });
  }, [navigate, next]);

  useEffect(() => {
    let active = true;

    supabase.auth.getSession().then(async ({ data }) => {
      if (!active || !data.session) return;

      const access = await verifyProfileAccess(data.session.user.id);
      if (!active) return;
      if (access === "ok") {
        goAfterSignIn();
        return;
      }
      if (access !== "error") setError(profileAccessMessage(access));
    });

    return () => {
      active = false;
    };
  }, [goAfterSignIn]);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    const res = await supabase.auth.signInWithPassword({ email, password });
    if (res.error) {
      setLoading(false);
      setError(signInErrorMessage(res.error.message));
      return;
    }
    if (!res.data.session) {
      setLoading(false);
      return;
    }

    const access = await verifyProfileAccess(res.data.session.user.id);
    setLoading(false);
    if (access !== "ok") {
      setError(profileAccessMessage(access));
      return;
    }
    goAfterSignIn();
  }

  async function onGoogle() {
    setError(null);
    setGoogleLoading(true);
    const message = await startGoogleSignIn(next);
    // On success the browser is already leaving for Google.
    if (message) {
      setGoogleLoading(false);
      setError(message);
    }
  }

  return (
    <div className={authPageClass}>
      <div className={authCardClass}>
        <AuthBrand />
        <h1 className={authTitleClass}>Sign in</h1>
        <p className={authLeadClass}>Internal portfolio management tool.</p>
        <Button
          type="button"
          variant="outline"
          size="lg"
          className="mt-6 w-full gap-2"
          onClick={() => void onGoogle()}
          disabled={googleLoading || loading}
        >
          <GoogleIcon />
          {googleLoading ? "Redirecting to Google..." : "Continue with Google"}
        </Button>
        <p className="mt-2 text-center text-xs text-muted-foreground">
          Use your @mediascaling.com account.
        </p>
        <div className="my-5 flex items-center gap-3" aria-hidden="true">
          <span className="h-px flex-1 bg-border" />
          <span className="text-xs text-muted-foreground">or sign in with email</span>
          <span className="h-px flex-1 bg-border" />
        </div>
        <form className="space-y-4" onSubmit={onSubmit}>
          <div className="space-y-1.5">
            <Label htmlFor="email">Email</Label>
            <Input
              id="email"
              type="email"
              autoComplete="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </div>
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-3">
              <Label htmlFor="password">Password</Label>
              <Link
                to="/auth/forgot-password"
                className="rounded-sm text-xs font-medium text-primary hover:underline focus-visible:ring-[3px] focus-visible:ring-ring focus-visible:outline-none"
              >
                Forgot password?
              </Link>
            </div>
            <Input
              id="password"
              type="password"
              autoComplete="current-password"
              required
              minLength={6}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </div>
          {(error || reason) && (
            <p className="text-sm text-destructive" role="alert">
              {error ?? (reason ? authExitMessage[reason] : null)}
            </p>
          )}
          <Button type="submit" size="lg" className="w-full" disabled={loading || googleLoading}>
            {loading ? "Please wait..." : "Sign in"}
          </Button>
        </form>
        <p className="mt-5 text-center text-xs text-muted-foreground">
          Media Scaling accounts start with read-only access. An admin can change your role from the
          Team area.
        </p>
      </div>
    </div>
  );
}

/** Google "G" mark, inline so no icon library is needed. */
function GoogleIcon() {
  return (
    <svg viewBox="0 0 48 48" className="h-4 w-4 shrink-0" aria-hidden="true" focusable="false">
      <path
        fill="#FFC107"
        d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z"
      />
      <path
        fill="#FF3D00"
        d="M6.3 14.7l6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z"
      />
      <path
        fill="#4CAF50"
        d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z"
      />
      <path
        fill="#1976D2"
        d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z"
      />
    </svg>
  );
}
