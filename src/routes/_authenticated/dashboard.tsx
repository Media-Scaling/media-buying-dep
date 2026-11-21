import { createFileRoute } from "@tanstack/react-router";
import { useMemo } from "react";
import { useAccountManagers, useCurrentProfile } from "@/features/management/queries";
import { canAccess } from "@/features/management/access-control";
import { useClientRiskOverview } from "@/features/portfolio/queries";
import { useSetupSummary } from "@/features/operations";
import { OverviewScreen, OverviewSkeleton } from "@/features/portfolio/components/overview-screen";
import { QueryFeedback } from "@/components/app/query-feedback";
import { amDisplayName } from "@/lib/am";

export const Route = createFileRoute("/_authenticated/dashboard")({
  head: () => ({
    meta: [
      { title: "Overview | Media Buying Hub" },
      {
        name: "description",
        content:
          "Every ads client's progress: clients per delivery stage, VSLs recorded, ads live and who needs attention.",
      },
      { property: "og:title", content: "Overview | Media Buying Hub" },
      { property: "og:description", content: "Every ads client's progress at a glance." },
    ],
  }),
  component: OverviewPage,
});

function OverviewPage() {
  const riskQuery = useClientRiskOverview();
  const assetsQuery = useSetupSummary();
  const { data: accountManagers } = useAccountManagers();
  const { data: profile } = useCurrentProfile();

  const vslRecordedIds = useMemo(
    () =>
      new Set(
        (assetsQuery.data ?? [])
          .filter((summary) => summary.vsl_recorded === "Approved")
          .map((summary) => summary.client_id),
      ),
    [assetsQuery.data],
  );

  const cpName = useMemo(() => {
    const names = new Map((accountManagers ?? []).map((am) => [am.id, amDisplayName(am)]));
    return (id: string | null) => (id ? (names.get(id) ?? "Unassigned") : "Unassigned");
  }, [accountManagers]);

  if (riskQuery.isPending) return <OverviewSkeleton />;
  if (riskQuery.isError)
    return (
      <QueryFeedback
        error
        loadingLabel="Loading overview..."
        errorLabel="Couldn't load the client overview."
        onRetry={() => void riskQuery.refetch()}
        retrying={riskQuery.isFetching}
      />
    );

  return (
    <OverviewScreen
      rows={riskQuery.data}
      vslRecordedIds={vslRecordedIds}
      cpName={cpName}
      canAddClient={canAccess(profile?.role, "portfolio.view")}
    />
  );
}
