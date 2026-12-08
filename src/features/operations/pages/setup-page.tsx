import { Link } from "@tanstack/react-router";
import { LayoutGrid, ListChecks, SearchX } from "lucide-react";
import { useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { EmptyState } from "@/components/app/empty-state";
import { PageBand } from "@/components/app/page-band";
import { QueryFeedback } from "@/components/app/query-feedback";
import { PillSelect, Segmented } from "@/components/app/segmented";
import { useClientOverview } from "@/features/portfolio/queries";
import { useClientPartnersWithUserNames } from "@/features/portfolio/client-partners";
import { CLIENT_PHASES, clientPartnerFilterOptions, matchesClientPartner } from "@/lib/am";
import { canAccess } from "@/features/management/access-control";
import { useCanCreateClient, useCanWrite, useCurrentProfile } from "@/features/management/queries";
import {
  useRequirementGrid,
  useStageRequirements,
  useUpdateRequirement,
} from "../api/requirement-queries";
import { groupRequirementsByStage, indexClientRequirements } from "../model/requirements";
import { AssetsGrid } from "../components/assets-grid";

type View = "all" | "attention" | "waiting" | "done";
/** "" = every client in the pipeline (active and paused). Opens on "active". */
type ClientState = "" | "active" | "paused";

/** The 7 delivery stages, one big number each (Paused is not a stage). */
const DELIVERY_STAGES = CLIENT_PHASES.filter((phase) => phase !== "Paused");

const CLIENT_STATE_OPTIONS = [
  { value: "active", label: "Active" },
  { value: "paused", label: "Paused" },
] as const;

/**
 * Cross-client grid: every client against the active requirements of every
 * stage (managed in Settings), grouped by stage and editable in place.
 */
export function SetupPage() {
  const clientsQuery = useClientOverview();
  const catalogQuery = useStageRequirements();
  const summaryQuery = useRequirementGrid();
  const updateRequirement = useUpdateRequirement();
  const { data: profile } = useCurrentProfile();
  const { data: clientPartners } = useClientPartnersWithUserNames();
  const canWrite = useCanWrite();
  const canCreateClient = useCanCreateClient();

  const [search, setSearch] = useState("");
  const [cpFilter, setCpFilter] = useState("");
  const [clientState, setClientState] = useState<ClientState>("active");
  const [view, setView] = useState<View>("all");

  // Churned clients left; paused ones stay visible (dimmed) like on the sheet.
  const clients = useMemo(
    () => (clientsQuery.data ?? []).filter((client) => client.in_pipeline),
    [clientsQuery.data],
  );
  const byClient = useMemo(() => indexClientRequirements(summaryQuery.data), [summaryQuery.data]);
  const groups = useMemo(
    () => groupRequirementsByStage(catalogQuery.data, { skipEmpty: true }),
    [catalogQuery.data],
  );

  const cpOptions = useMemo(
    () =>
      clientPartnerFilterOptions(
        clientPartners,
        clients.map((client) => client.client_partner_id),
      ),
    [clientPartners, clients],
  );

  const allRows = useMemo(
    () =>
      clients.map((client) => ({
        client,
        requirements: byClient.get(client.client_id) ?? null,
      })),
    [clients, byClient],
  );

  // Search, Client Partner and Status: the big numbers and the Show counts follow them.
  const filteredRows = useMemo(() => {
    const term = search.trim().toLowerCase();
    return allRows.filter(({ client }) => {
      if (term && !`${client.name} ${client.business ?? ""}`.toLowerCase().includes(term))
        return false;
      if (!matchesClientPartner(client.client_partner_id, cpFilter)) return false;
      // Active = not paused (churned clients are already out of the pipeline).
      if (clientState === "active") return !client.is_inactive;
      if (clientState === "paused") return client.is_paused;
      return true;
    });
  }, [allRows, search, cpFilter, clientState]);

  const counts = useMemo(
    () => ({
      attention: filteredRows.filter(({ client }) => client.assets_not_approved > 0).length,
      waiting: filteredRows.filter(({ client }) => client.assets_sent > 0).length,
      done: filteredRows.filter(
        ({ client }) => client.assets_total > 0 && client.assets_done === client.assets_total,
      ).length,
    }),
    [filteredRows],
  );

  const stageStats = useMemo(
    () =>
      DELIVERY_STAGES.map((stage) => ({
        label: stage,
        value: String(filteredRows.filter(({ client }) => client.phase === stage).length),
      })),
    [filteredRows],
  );

  const rows = useMemo(
    () =>
      filteredRows
        .filter(({ client }) => {
          if (view === "attention") return client.assets_not_approved > 0;
          if (view === "waiting") return client.assets_sent > 0;
          if (view === "done")
            return client.assets_total > 0 && client.assets_done === client.assets_total;
          return true;
        })
        .sort((a, b) =>
          (a.client.business || a.client.name).localeCompare(b.client.business || b.client.name),
        ),
    [filteredRows, view],
  );

  const isLoading = clientsQuery.isPending || summaryQuery.isPending || catalogQuery.isPending;
  const isError = clientsQuery.isError || summaryQuery.isError || catalogQuery.isError;

  return (
    <div className="space-y-6">
      <PageBand
        eyebrow="Clients"
        title="Requirements"
        description="Every client against the requirements of each stage. Click a cell to change its status."
        stats={[{ label: "Clients", value: String(filteredRows.length) }, ...stageStats]}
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
        <PillSelect
          label="Status"
          value={clientState}
          onChange={(value) => setClientState(value as ClientState)}
          allLabel="Active and paused"
          options={CLIENT_STATE_OPTIONS}
        />
        <Segmented
          label="Show"
          value={view}
          onChange={(value) => setView(value as View)}
          options={[
            { value: "all", label: "All", count: filteredRows.length },
            { value: "waiting", label: "Waiting approval", count: counts.waiting },
            { value: "attention", label: "Not approved", count: counts.attention },
            { value: "done", label: "All approved", count: counts.done },
          ]}
        />
      </div>

      {isError ? (
        <QueryFeedback
          error
          loadingLabel="Loading assets..."
          errorLabel="Couldn't load the assets grid."
          onRetry={() => {
            void clientsQuery.refetch();
            void summaryQuery.refetch();
            void catalogQuery.refetch();
          }}
          retrying={clientsQuery.isFetching || summaryQuery.isFetching || catalogQuery.isFetching}
        />
      ) : isLoading ? (
        <div
          className="h-80 animate-pulse rounded-xl bg-card shadow-card"
          aria-busy="true"
          aria-label="Loading assets"
        />
      ) : groups.length === 0 ? (
        <section className="rounded-xl bg-card shadow-card">
          <EmptyState
            icon={ListChecks}
            title="No stage requirements yet"
            description="Requirements are set per stage in Settings. Clients move past stages without requirements manually."
            action={
              canAccess(profile?.role, "process.manage") ? (
                <Button asChild variant="cta">
                  <Link to="/stage-requirements">Set up requirements</Link>
                </Button>
              ) : undefined
            }
          />
        </section>
      ) : allRows.length === 0 ? (
        <section className="rounded-xl bg-card shadow-card">
          <EmptyState
            icon={LayoutGrid}
            title="No clients to track yet"
            description="Each new client gets every stage requirement automatically, starting as Not started."
            action={
              canCreateClient ? (
                <Button asChild variant="cta">
                  <Link to="/clients/new">Add client</Link>
                </Button>
              ) : undefined
            }
          />
        </section>
      ) : rows.length === 0 ? (
        <section className="rounded-xl bg-card shadow-card">
          <EmptyState
            compact
            icon={SearchX}
            title="No clients match"
            description="Change the search or the filters to see more clients."
          />
        </section>
      ) : (
        <AssetsGrid
          rows={rows}
          groups={groups}
          readOnly={!canWrite}
          onChange={(row, status) => updateRequirement(row.id, { status })}
        />
      )}
    </div>
  );
}
