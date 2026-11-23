import { createFileRoute } from "@tanstack/react-router";
import { useCurrentProfile } from "@/features/management/queries";
import { canAccess, canWrite } from "@/features/management/access-control";
import { useClientOverview } from "@/features/portfolio/queries";
import { OverviewScreen, OverviewSkeleton } from "@/features/portfolio/components/overview-screen";
import { QueryFeedback } from "@/components/app/query-feedback";
import { parsePeriodSearch, type PeriodSearch } from "@/features/media-buying/period-search";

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
  validateSearch: (search: Record<string, unknown>): PeriodSearch => parsePeriodSearch(search),
  component: OverviewPage,
});

function OverviewPage() {
  const riskQuery = useClientOverview();
  const { data: profile } = useCurrentProfile();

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
      canAddClient={canWrite(profile?.role) && canAccess(profile?.role, "portfolio.view")}
      canWrite={canWrite(profile?.role)}
    />
  );
}
