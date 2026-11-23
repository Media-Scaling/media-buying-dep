import { createFileRoute, Link } from "@tanstack/react-router";
import { useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { authRedirectUrl } from "@/lib/app-url";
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

export const Route = createFileRoute("/auth/forgot-password")({
  ssr: false,
  head: () => ({
    meta: [
      { title: "Forgot password | Media Buying Hub" },
      {
        name: "description",
        content: "Request a password reset for Media Buying Hub.",
      },
    ],
  }),
  component: ForgotPasswordPage,
});

function ForgotPasswordPage() {
  const [email, setEmail] = useState("");
  const [loading, setLoading] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setError(null);
    setLoading(true);

    const redirectTo = authRedirectUrl(window.location.origin, "/auth/reset-password");
    const { error: resetError } = await supabase.auth.resetPasswordForEmail(
      email.trim().toLowerCase(),
      { redirectTo },
    );

    setLoading(false);
    if (resetError) {
      setError("The reset email could not be requested. Please try again shortly.");
      return;
    }

    setSent(true);
  }

  return (
    <div className={authPageClass}>
      <div className={authCardClass}>
        <AuthBrand />
        <h1 className={authTitleClass}>Reset your password</h1>
        <p className={authLeadClass}>
          Enter your work email and we will send password reset instructions.
        </p>

        {sent ? (
          <div className="mt-6 space-y-4">
            <p className="text-sm text-foreground">
              If an account exists for that email, a reset link has been sent.
            </p>
            <p className="text-xs text-muted-foreground">
              Check your inbox and spam folder. The link can only be used for a limited time.
            </p>
            <Button asChild variant="secondary" size="lg" className="w-full">
              <Link to="/auth">Back to sign in</Link>
            </Button>
          </div>
        ) : (
          <form className="mt-6 space-y-4" onSubmit={submit}>
            <div className="space-y-1.5">
              <Label htmlFor="reset-email">Email</Label>
              <Input
                id="reset-email"
                type="email"
                autoComplete="email"
                required
                value={email}
                onChange={(event) => setEmail(event.target.value)}
              />
            </div>
            {error && <p className="text-sm text-destructive">{error}</p>}
            <Button type="submit" size="lg" className="w-full" disabled={loading}>
              {loading ? "Sending..." : "Send reset link"}
            </Button>
            <Button asChild type="button" variant="ghost" size="lg" className="w-full">
              <Link to="/auth">Back to sign in</Link>
            </Button>
          </form>
        )}
      </div>
    </div>
  );
}
