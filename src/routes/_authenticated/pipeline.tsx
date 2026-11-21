import { createFileRoute, Link } from "@tanstack/react-router";
import { Columns3 } from "lucide-react";
import { useMemo, useState } from "react";
import { useAccountManagers } from "@/features/management/queries";
import { requireCapabilityAccess } from "@/features/management/authorization";
import { useClientRiskOverview } from "@/features/portfolio/queries";
import { inPipeline, isAdsLive, isPausedClient } from "@/features/portfolio/overview-model";
import { PipelineBoard, PipelineSkeleton } from "@/features/portfolio/components/pipeline-board";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { EmptyState } from "@/components/app/empty-state";
import { PageBand } from "@/components/app/page-band";
import { PillSelect, Segmented } from "@/components/app/segmented";
import { QueryFeedback } from "@/components/app/query-feedback";
import { CLIENT_OFFERS, amDisplayName } from "@/lib/am";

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
  component: PipelinePage,
});

function PipelinePage() {
  const riskQuery = useClientRiskOverview();
  const { data: accountManagers } = useAccountManagers();
  const [search, setSearch] = useState("");
  const [cpFilter, setCpFilter] = useState("");
  const [offer, setOffer] = useState("");

  const cpName = useMemo(() => {
    const names = new Map((accountManagers ?? []).map((am) => [am.id, amDisplayName(am)]));
    return (id: string | null) => (id ? (names.get(id) ?? "Unassigned") : "Unassigned");
  }, [accountManagers]);

  const pipeline = useMemo(() => inPipeline(riskQuery.data ?? []), [riskQuery.data]);
  const rows = useMemo(() => {
    const term = search.trim().toLowerCase();
    return pipeline.filter((row) => {
      if (cpFilter && (row.assigned_am_id ?? "none") !== cpFilter) return false;
      if (offer && row.offer !== offer) return false;
      if (term && !`${row.name} ${row.business ?? ""}`.toLowerCase().includes(term)) return false;
      return true;
    });
  }, [pipeline, cpFilter, offer, search]);

  const live = pipeline.filter(isAdsLive).length;
  const paused = pipeline.filter(isPausedClient).length;
  const filtered = Boolean(search || cpFilter || offer);

  return (
    <div className="space-y-5">
      <PageBand
        eyebrow="Media Buying · Delivery"
        title="Pipeline"
        description="One column per delivery stage. Open a card to update the client."
        stats={[
          { label: "In pipeline", value: String(pipeline.length) },
          { label: "Building", value: String(pipeline.length - live - paused), hint: "stages 1-4" },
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
          className="h-9 w-full rounded-full bg-card px-4 sm:w-64"
        />
        <PillSelect
          label="Client Partner"
          value={cpFilter}
          onChange={setCpFilter}
          allLabel="All Client Partners"
          options={[
            ...(accountManagers ?? []).map((am) => ({ value: am.id, label: amDisplayName(am) })),
            { value: "none", label: "Unassigned" },
          ]}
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
        {filtered && (
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              setSearch("");
              setCpFilter("");
              setOffer("");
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
        <section className="rounded-xl border border-border bg-card">
          <EmptyState
            icon={Columns3}
            title="The board is empty"
            description="Clients land in Onboarding when they are added, then move stage by stage up to Scale."
            action={
              <Button asChild variant="cta">
                <Link to="/clients/new">Add client</Link>
              </Button>
            }
          />
        </section>
      ) : (
        <PipelineBoard rows={rows} cpName={cpName} />
      )}
    </div>
  );
}
