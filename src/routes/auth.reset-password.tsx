import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { PasswordUpdateCard } from "@/components/auth/password-update-card";

export const Route = createFileRoute("/auth/reset-password")({
  ssr: false,
  head: () => ({
    meta: [
      { title: "Choose a new password | Media Buying Hub" },
      {
        name: "description",
        content: "Choose a new password for Media Buying Hub.",
      },
    ],
  }),
  component: ResetPasswordPage,
});

function ResetPasswordPage() {
  const navigate = useNavigate();

  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4 py-10">
      <PasswordUpdateCard
        brand
        title="Choose a new password"
        description="Enter a new password for your account."
        submitLabel="Update password"
        invalidMessage="This reset link is invalid or has expired. Request a new link from the sign-in page."
        onSuccess={() => navigate({ to: "/dashboard", replace: true })}
        onInvalidBack={() => navigate({ to: "/auth" })}
      />
    </div>
  );
}
