import { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { MIN_PASSWORD_LENGTH, validateNewPassword } from "@/lib/auth-password";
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

type PasswordUpdateCardProps = {
  title: string;
  description: string;
  submitLabel: string;
  invalidMessage: string;
  onSuccess: () => void;
  onInvalidBack?: () => void;
  readLinkErrors?: boolean;
  /** Sign-in screens show the Media Scaling mark and a centered title. */
  brand?: boolean;
};

type SessionState = "checking" | "ready" | "invalid";

function authLinkError() {
  const query = new URLSearchParams(window.location.search);
  const hash = new URLSearchParams(window.location.hash.replace(/^#/, ""));
  return query.get("error_description") || hash.get("error_description");
}

export function PasswordUpdateCard({
  title,
  description,
  submitLabel,
  invalidMessage,
  onSuccess,
  onInvalidBack,
  readLinkErrors = true,
  brand = false,
}: PasswordUpdateCardProps) {
  const [sessionState, setSessionState] = useState<SessionState>("checking");
  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let active = true;
    const linkError = readLinkErrors ? authLinkError() : null;
    if (linkError) {
      setError(linkError);
      setSessionState("invalid");
      return;
    }

    const { data: listener } = supabase.auth.onAuthStateChange((_event, session) => {
      if (active && session) setSessionState("ready");
    });

    supabase.auth.getSession().then(({ data, error: sessionError }) => {
      if (!active) return;
      if (sessionError) setError(sessionError.message);
      setSessionState(data.session ? "ready" : "invalid");
    });

    return () => {
      active = false;
      listener.subscription.unsubscribe();
    };
  }, [readLinkErrors]);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setError(null);

    const validationError = validateNewPassword(password, confirmation);
    if (validationError) {
      setError(validationError);
      return;
    }

    setSaving(true);
    const { error: updateError } = await supabase.auth.updateUser({ password });
    setSaving(false);

    if (updateError) {
      setError(updateError.message);
      return;
    }

    setPassword("");
    setConfirmation("");
    onSuccess();
  }

  return (
    <div
      className={
        brand ? authCardClass : "w-full max-w-2xl rounded-xl bg-card p-4 shadow-card sm:p-5"
      }
    >
      {brand ? (
        <>
          <AuthBrand />
          <h1 className={authTitleClass}>{title}</h1>
          <p className={authLeadClass}>{description}</p>
        </>
      ) : (
        <>
          <h2 className="text-[15px] font-semibold tracking-[-0.01em]">{title}</h2>
          <p className="mt-1 text-[13px] text-muted-foreground">{description}</p>
        </>
      )}

      {sessionState === "checking" && (
        <p className="mt-6 text-sm text-muted-foreground">Validating your session...</p>
      )}

      {sessionState === "invalid" && (
        <div className="mt-6 space-y-4">
          <p className="text-sm text-destructive">{error || invalidMessage}</p>
          {onInvalidBack && (
            <Button type="button" variant="outline" className="w-full" onClick={onInvalidBack}>
              Back to sign in
            </Button>
          )}
        </div>
      )}

      {sessionState === "ready" && (
        <form className="mt-6 space-y-4" onSubmit={submit}>
          <div className="space-y-1.5">
            <Label htmlFor="new-password">New password</Label>
            <Input
              id="new-password"
              type="password"
              required
              minLength={MIN_PASSWORD_LENGTH}
              autoComplete="new-password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
            />
            <p className="text-xs text-muted-foreground">
              Use at least {MIN_PASSWORD_LENGTH} characters.
            </p>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="confirm-password">Confirm new password</Label>
            <Input
              id="confirm-password"
              type="password"
              required
              minLength={MIN_PASSWORD_LENGTH}
              autoComplete="new-password"
              value={confirmation}
              onChange={(event) => setConfirmation(event.target.value)}
            />
          </div>
          {error && <p className="text-sm text-destructive">{error}</p>}
          <Button type="submit" className="w-full" disabled={saving}>
            {saving ? "Saving..." : submitLabel}
          </Button>
        </form>
      )}
    </div>
  );
}
