import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  authExitMessage,
  parseAuthExitReason,
  signInErrorMessage,
  type AuthExitReason,
} from "@/lib/auth-access";

export const Route = createFileRoute("/auth/")({
  ssr: false,
  validateSearch: (search: Record<string, unknown>): { reason?: AuthExitReason } => {
    const reason = parseAuthExitReason(search["reason"]);
    return reason ? { reason } : {};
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
  const { reason } = Route.useSearch();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    let active = true;

    supabase.auth.getSession().then(async ({ data }) => {
      if (!active || !data.session) return;

      const { data: profile, error: profileError } = await supabase
        .from("profiles")
        .select("is_active")
        .eq("id", data.session.user.id)
        .maybeSingle();
      if (!active) return;

      if (!profileError && profile?.is_active) {
        navigate({ to: "/dashboard", replace: true });
        return;
      }
      if (!profileError) {
        await supabase.auth.signOut({ scope: "local" });
        if (active) {
          setError(profile ? authExitMessage.deactivated : authExitMessage["access-denied"]);
        }
      }
    });

    return () => {
      active = false;
    };
  }, [navigate]);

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

    const { data: profile, error: profileError } = await supabase
      .from("profiles")
      .select("is_active")
      .eq("id", res.data.session.user.id)
      .maybeSingle();
    if (profileError) {
      setLoading(false);
      setError("We couldn't verify your account access. Please try again.");
      return;
    }
    if (!profile?.is_active) {
      await supabase.auth.signOut({ scope: "local" });
      setLoading(false);
      setError(profile ? authExitMessage.deactivated : authExitMessage["access-denied"]);
      return;
    }
    setLoading(false);
    navigate({ to: "/dashboard", replace: true });
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-muted/40 px-4">
      <div className="w-full max-w-sm rounded-lg border border-border bg-card p-6 shadow-sm">
        <h1 className="text-lg font-semibold tracking-tight">Media Buying Hub</h1>
        <p className="mt-1 text-sm text-muted-foreground">Internal portfolio management tool.</p>
        <form className="mt-6 space-y-4" onSubmit={onSubmit}>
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
              <Link to="/auth/forgot-password" className="text-xs text-primary hover:underline">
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
            <p className="text-sm text-destructive">
              {error ?? (reason ? authExitMessage[reason] : null)}
            </p>
          )}
          <Button type="submit" className="w-full" disabled={loading}>
            {loading ? "Please wait..." : "Sign in"}
          </Button>
        </form>
        <p className="mt-4 text-xs text-muted-foreground">
          There is no public sign-up. A manager must invite you from the Team area.
        </p>
      </div>
    </div>
  );
}
