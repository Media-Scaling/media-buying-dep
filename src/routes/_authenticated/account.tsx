import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { toast } from "sonner";
import { PasswordUpdateCard } from "@/components/auth/password-update-card";

export const Route = createFileRoute("/_authenticated/account")({
  head: () => ({
    meta: [
      { title: "Account security | Media Buying Hub" },
      {
        name: "description",
        content: "Manage your Media Buying Hub password.",
      },
    ],
  }),
  component: AccountSecurityPage,
});

function AccountSecurityPage() {
  const [version, setVersion] = useState(0);

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-[28px] leading-[1.15] font-bold tracking-[-0.022em] sm:text-[34px]">
          Account security
        </h1>
        <p className="text-sm text-muted-foreground">Update the password used to sign in.</p>
      </div>
      <PasswordUpdateCard
        key={version}
        title="Change password"
        description="Choose a new password for your account."
        submitLabel="Change password"
        invalidMessage="Your session has expired. Sign in again before changing your password."
        readLinkErrors={false}
        onSuccess={() => {
          toast.success("Password updated");
          setVersion((current) => current + 1);
        }}
      />
    </div>
  );
}
