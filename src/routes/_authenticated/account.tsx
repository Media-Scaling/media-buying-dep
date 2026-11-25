import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { toast } from "sonner";
import { PasswordUpdateCard } from "@/components/auth/password-update-card";
import { PageHeader } from "@/components/app/page-band";
import { QueryFeedback } from "@/components/app/query-feedback";
import { useCurrentProfile } from "@/features/management/queries";
import { ProfileCard } from "@/features/management/components/profile-card";

export const Route = createFileRoute("/_authenticated/account")({
  head: () => ({
    meta: [
      { title: "Account | Media Buying Hub" },
      {
        name: "description",
        content: "Edit your Media Buying Hub profile and change your password.",
      },
    ],
  }),
  component: AccountPage,
});

function AccountPage() {
  const [version, setVersion] = useState(0);
  const profileQuery = useCurrentProfile();
  const profile = profileQuery.data;

  return (
    <div className="space-y-5">
      <PageHeader title="Account" description="Your profile and the password used to sign in." />

      {profile ? (
        <ProfileCard key={profile.id} profile={profile} />
      ) : (
        <div className="w-full max-w-2xl">
          <QueryFeedback
            error={profileQuery.isError || (profileQuery.isSuccess && !profile)}
            loadingLabel="Loading your profile..."
            errorLabel="We couldn't load your profile."
            onRetry={() => void profileQuery.refetch()}
            retrying={profileQuery.isFetching}
          />
        </div>
      )}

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
