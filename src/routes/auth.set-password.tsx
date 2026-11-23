import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { PasswordUpdateCard } from "@/components/auth/password-update-card";

export const Route = createFileRoute("/auth/set-password")({
  ssr: false,
  head: () => ({
    meta: [
      { title: "Set password | Media Buying Hub" },
      {
        name: "description",
        content: "Finish setting up your Media Buying Hub account.",
      },
    ],
  }),
  component: SetPasswordPage,
});

function SetPasswordPage() {
  const navigate = useNavigate();

  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4 py-10">
      <PasswordUpdateCard
        brand
        title="Create your password"
        description="Finish setting up your Media Buying Hub account."
        submitLabel="Create password"
        invalidMessage="This invitation is invalid or has expired. Ask a manager to send a new one."
        onSuccess={() => navigate({ to: "/dashboard", replace: true })}
        onInvalidBack={() => navigate({ to: "/auth" })}
      />
    </div>
  );
}
