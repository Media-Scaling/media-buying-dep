import { createFileRoute } from "@tanstack/react-router";
import { useCurrentProfile } from "@/features/management/queries";
import { canAccess, canCreateClient, canWrite } from "@/features/management/access-control";
import { useClientOverview } from "@/features/portfolio/queries";
import { OverviewScreen } from "@/features/portfolio/components/overview-screen";
import { parsePeriodSearch, type PeriodSearch } from "@/features/media-buying/period-search";

export const Route = createFileRoute("/_authenticated/dashboard")({
  head: () => ({
    meta: [
      { title: "Overview | Media Buying Hub" },
      {
        name: "description",
        content:
          "Management dashboard: active and new clients, ad spend, revenue, ROAS, sales and the sales funnel for any period, plus clients per delivery stage.",
      },
      { property: "og:title", content: "Overview | Media Buying Hub" },
      { property: "og:description", content: "Clients, results and the sales funnel at a glance." },
    ],
  }),
  validateSearch: (search: Record<string, unknown>): PeriodSearch => parsePeriodSearch(search),
  component: OverviewPage,
});

/**
 * The header, the management dashboard and the pipeline history render at
 * once (C22); only the pieces that read client_overview rows (today's
 * pipeline counts, the "no clients yet" state) wait for them.
 */
function OverviewPage() {
  const riskQuery = useClientOverview();
  const { data: profile } = useCurrentProfile();

  return (
    <OverviewScreen
      rows={riskQuery.data}
      rowsFailed={riskQuery.isError && !riskQuery.data}
      retryRows={() => void riskQuery.refetch()}
      retryingRows={riskQuery.isFetching}
      canAddClient={canCreateClient(profile?.role) && canAccess(profile?.role, "portfolio.view")}
      canWrite={canWrite(profile?.role)}
    />
  );
}
