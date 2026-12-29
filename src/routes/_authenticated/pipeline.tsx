import { createFileRoute, Link } from "@tanstack/react-router";
import { Columns3 } from "lucide-react";
import { useMemo, useState } from "react";
import { requireCapabilityAccess } from "@/features/management/authorization";
import { useCanCreateClient, useCanWrite } from "@/features/management/queries";
import { useClientOverview } from "@/features/portfolio/queries";
import { useClientPartnersWithUserNames } from "@/features/portfolio/client-partners";
import { prefetchPipeline } from "@/features/route-prefetch";
import { inPipeline, isAdsLive, isPausedClient } from "@/features/portfolio/overview-model";
import { PipelineBoard, PipelineSkeleton } from "@/features/portfolio/components/pipeline-board";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { EmptyState } from "@/components/app/empty-state";
import { PageBand } from "@/components/app/page-band";
import { PillSelect, Segmented } from "@/components/app/segmented";
import { QueryFeedback } from "@/components/app/query-feedback";
import { LaunchFilterControl } from "@/components/app/launch-chip";
import { matchesLaunchFilter, type LaunchFilter } from "@/features/portfolio/launch-model";
import { CLIENT_OFFERS, clientPartnerFilterOptions, matchesClientPartner } from "@/lib/am";
import { businessDate } from "@/lib/business-calendar";

export const Route = createFileRoute("/_authenticated/pipeline")({
  head: () => ({
    meta: [
      { title: "Pipeline | Media Buying Hub" },
      {
        name: "description",
        content: "Every ads client on a board by delivery stage: Onboarding to Scale, plus Paused.",
      },
      { property: "og:title", content: "Pipeline | Media Buying Hub" },
      { property: "og:description", content: "Ads clients by delivery stage." },
    ],
  }),
  beforeLoad: requireCapabilityAccess("portfolio.view"),
  // Starts the screen's queries on hover or navigation; never waits (C22).
  loader: ({ context }) => prefetchPipeline(context.queryClient),
  component: PipelinePage,
});

function PipelinePage() {
  const riskQuery = useClientOverview();
  const canWrite = useCanWrite();
  const canCreateClient = useCanCreateClient();
  const { data: clientPartners } = useClientPartnersWithUserNames();
  const [search, setSearch] = useState("");
  const [cpFilter, setCpFilter] = useState("");
  const [offer, setOffer] = useState("");
  const [launch, setLaunch] = useState<LaunchFilter>("");
  // Business today for the launch countdown and the This week / This month windows.
  const today = businessDate();

  const pipeline = useMemo(() => inPipeline(riskQuery.data ?? []), [riskQuery.data]);
  const cpOptions = useMemo(
    () =>
      clientPartnerFilterOptions(
        clientPartners,
        pipeline.map((row) => row.client_partner_id),
      ),
    [clientPartners, pipeline],
  );
  const rows = useMemo(() => {
    const term = search.trim().toLowerCase();
    return pipeline.filter((row) => {
      if (!matchesClientPartner(row.client_partner_id, cpFilter)) return false;
      if (offer && row.offer !== offer) return false;
      if (!matchesLaunchFilter(row, launch, today)) return false;
      if (term && !`${row.name} ${row.business ?? ""}`.toLowerCase().includes(term)) return false;
      return true;
    });
  }, [pipeline, cpFilter, offer, launch, today, search]);

  const live = pipeline.filter(isAdsLive).length;
  const paused = pipeline.filter(isPausedClient).length;
  const building = pipeline.filter((row) => row.is_building).length;
  const filtered = Boolean(search || cpFilter || offer || launch);

  return (
    <div className="space-y-6">
      <PageBand
        title="Pipeline"
        description="One column per delivery stage, earliest expected ads launch first. Open a card to update the client."
        stats={[
          {
            label: "In pipeline",
            value: String(pipeline.length),
            hint: `${pipeline.length - paused} active, ${paused} paused`,
          },
          { label: "Building", value: String(building), hint: "stages 1-4" },
          { label: "Ads live", value: String(live), hint: "stages 5-7" },
          { label: "Paused", value: String(paused) },
        ]}
      />

      <div className="flex flex-wrap items-center gap-2">
        <Input
          type="search"
          aria-label="Search clients"
          placeholder="Search client or business"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          className="h-8 w-full rounded-lg bg-fill shadow-none sm:w-64 dark:bg-fill"
        />
        <PillSelect
          label="Client Partner"
          value={cpFilter}
          onChange={setCpFilter}
          allLabel="All Client Partners"
          options={cpOptions}
        />
        <Segmented
          label="Offer"
          value={offer}
          onChange={setOffer}
          options={[
            { value: "", label: "All offers" },
            ...CLIENT_OFFERS.map((value) => ({ value, label: value })),
          ]}
        />
        <LaunchFilterControl value={launch} onChange={setLaunch} />
        {filtered && (
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              setSearch("");
              setCpFilter("");
              setOffer("");
              setLaunch("");
            }}
          >
            Clear
          </Button>
        )}
      </div>

      {riskQuery.isPending ? (
        <PipelineSkeleton />
      ) : riskQuery.isError ? (
        <QueryFeedback
          error
          loadingLabel="Loading pipeline..."
          errorLabel="Couldn't load the pipeline."
          onRetry={() => void riskQuery.refetch()}
          retrying={riskQuery.isFetching}
        />
      ) : pipeline.length === 0 ? (
        <section className="rounded-xl bg-card shadow-card">
          <EmptyState
            icon={Columns3}
            title="The board is empty"
            description="Clients land in Onboarding when they are added, then move stage by stage up to Scale."
            action={
              canCreateClient ? (
                <Button asChild variant="cta">
                  <Link to="/clients/new">Add client</Link>
                </Button>
              ) : undefined
            }
          />
        </section>
      ) : (
        <PipelineBoard rows={rows} today={today} />
      )}
    </div>
  );
}
