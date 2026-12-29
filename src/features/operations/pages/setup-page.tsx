import { Link } from "@tanstack/react-router";
import { LayoutGrid, ListChecks, SearchX } from "lucide-react";
import { useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { EmptyState, Legend } from "@/components/app/empty-state";
import { PageBand } from "@/components/app/page-band";
import { QueryFeedback } from "@/components/app/query-feedback";
import { PillSelect, Segmented } from "@/components/app/segmented";
import { useClientOverview } from "@/features/portfolio/queries";
import { useClientPartnersWithUserNames } from "@/features/portfolio/client-partners";
import { useCloseModels } from "@/features/portfolio/close-models";
import { CLIENT_PHASES, clientPartnerFilterOptions, matchesClientPartner } from "@/lib/am";
import { canAccess } from "@/features/management/access-control";
import { useCanCreateClient, useCanWrite, useCurrentProfile } from "@/features/management/queries";
import {
  useRequirementGrid,
  useStageRequirements,
  useUpdateRequirement,
} from "../api/requirement-queries";
import { groupRequirementsByStage, indexClientRequirements } from "../model/requirements";
import {
  closeModelFilterOptions,
  closeModelKey,
  requirementBlocks,
  rowProgress,
  type RowProgress,
} from "../model/requirement-blocks";
import { SETUP_STATUS, setupStatusFill } from "../model/setup";
import { useStageMoveNotice } from "../components/use-stage-move-notice";
import { RequirementBlockCard } from "../components/requirement-block";

type View = "all" | "attention" | "waiting" | "done";
/** "" = every client in the pipeline (active and paused). Opens on "active". */
type ClientState = "" | "active" | "paused";

/** The 7 delivery stages, one big number each (Paused is not a stage). */
const DELIVERY_STAGES = CLIENT_PHASES.filter((phase) => phase !== "Paused");

/** The first big number says which clients it counts. */
const CLIENT_COUNT_LABEL: Record<ClientState, string> = {
  "": "Clients",
  active: "Active clients",
  paused: "Paused clients",
};

/** What each Show option keeps, by the client's counts in the chosen stage. */
const VIEW_FILTER: Record<View, (progress: RowProgress) => boolean> = {
  all: () => true,
  waiting: (progress) => progress.waiting > 0,
  attention: (progress) => progress.notApproved > 0,
  done: (progress) => progress.total > 0 && progress.approved === progress.total,
};

const CLIENT_STATE_OPTIONS = [
  { value: "active", label: "Active" },
  { value: "paused", label: "Paused" },
] as const;

/**
 * Every client against the requirements of its close model (managed in
 * Settings), editable in place: one block per close model, each with only the
 * columns that apply to it.
 */
export function SetupPage() {
  const clientsQuery = useClientOverview();
  const catalogQuery = useStageRequirements();
  const summaryQuery = useRequirementGrid();
  const updateRequirement = useUpdateRequirement();
  const { data: profile } = useCurrentProfile();
  const { data: clientPartners } = useClientPartnersWithUserNames();
  const { data: closeModels, isPending: closeModelsPending } = useCloseModels();
  const canWrite = useCanWrite();
  const canCreateClient = useCanCreateClient();

  const [search, setSearch] = useState("");
  const [cpFilter, setCpFilter] = useState("");
  const [clientState, setClientState] = useState<ClientState>("active");
  const [view, setView] = useState<View>("all");
  /** Close model id or NO_CLOSE_MODEL; "" = every block. */
  const [modelChoice, setModelFilter] = useState("");
  /** "" = the columns of every stage. */
  const [stageChoice, setStage] = useState("");
  /** Keys of the collapsed blocks; kept while filters hide and show them. */
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set());

  // Churned clients left; paused ones stay visible (dimmed) like on the sheet.
  const clients = useMemo(
    () => (clientsQuery.data ?? []).filter((client) => client.in_pipeline),
    [clientsQuery.data],
  );
  const expectMove = useStageMoveNotice(clients);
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

  const modelOptions = useMemo(
    () => closeModelFilterOptions(clients, closeModels),
    [clients, closeModels],
  );
  // A choice that is no longer offered (its last client or requirement left) means "all".
  const modelFilter = modelOptions.some((option) => option.value === modelChoice)
    ? modelChoice
    : "";
  const stage = groups.some((group) => group.stage === stageChoice) ? stageChoice : "";

  const allRows = useMemo(
    () =>
      clients.map((client) => ({
        client,
        requirements: byClient.get(client.client_id) ?? null,
      })),
    [clients, byClient],
  );

  // Search, Close model, Client Partner and Status: the big numbers and the Show counts follow them.
  const filteredRows = useMemo(() => {
    const term = search.trim().toLowerCase();
    return allRows.filter(({ client }) => {
      if (term && !`${client.name} ${client.business ?? ""}`.toLowerCase().includes(term))
        return false;
      if (modelFilter && closeModelKey(client) !== modelFilter) return false;
      if (!matchesClientPartner(client.client_partner_id, cpFilter)) return false;
      // Active = not paused (churned clients are already out of the pipeline).
      if (clientState === "active") return !client.is_inactive;
      if (clientState === "paused") return client.is_paused;
      return true;
    });
  }, [allRows, search, modelFilter, cpFilter, clientState]);

  const counts = useMemo(() => {
    const progress = filteredRows.map((row) => rowProgress(row, stage));
    return {
      attention: progress.filter(VIEW_FILTER.attention).length,
      waiting: progress.filter(VIEW_FILTER.waiting).length,
      done: progress.filter(VIEW_FILTER.done).length,
    };
  }, [filteredRows, stage]);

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
        .filter((row) => VIEW_FILTER[view](rowProgress(row, stage)))
        .sort((a, b) =>
          (a.client.business || a.client.name).localeCompare(b.client.business || b.client.name),
        ),
    [filteredRows, view, stage],
  );

  const blocks = useMemo(
    () => requirementBlocks(rows, groups, closeModels, stage),
    [rows, groups, closeModels, stage],
  );

  const isLoading =
    clientsQuery.isPending ||
    summaryQuery.isPending ||
    catalogQuery.isPending ||
    closeModelsPending;

  function toggleBlock(key: string, open: boolean) {
    setCollapsed((current) => {
      const next = new Set(current);
      if (open) next.delete(key);
      else next.add(key);
      return next;
    });
  }

  const isError = clientsQuery.isError || summaryQuery.isError || catalogQuery.isError;

  return (
    <div className="space-y-6">
      <PageBand
        eyebrow="Clients"
        title="Requirements"
        description="Every client against the requirements of its close model. Click a cell to change its status."
        stats={[
          {
            label: CLIENT_COUNT_LABEL[clientState],
            value: String(filteredRows.length),
            hint: `of ${clients.length} in pipeline`,
          },
          ...stageStats,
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
          label="Close model"
          value={modelFilter}
          onChange={setModelFilter}
          allLabel="All close models"
          options={modelOptions}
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

      {groups.length > 0 && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2.5">
          <Segmented
            label="Stage"
            value={stage}
            onChange={setStage}
            options={[
              { value: "", label: "All stages" },
              ...groups.map((group) => ({ value: group.stage, label: group.stage })),
            ]}
          />
          <Legend
            items={SETUP_STATUS.map((status) => ({
              label: status,
              fill: setupStatusFill[status],
            }))}
          />
        </div>
      )}

      {isError ? (
        <QueryFeedback
          error
          loadingLabel="Loading requirements..."
          errorLabel="Couldn't load the requirements."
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
          aria-label="Loading requirements"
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
        <div className="space-y-4">
          {blocks.map((block) => (
            <RequirementBlockCard
              key={block.key}
              block={block}
              stage={stage}
              open={!collapsed.has(block.key)}
              onOpenChange={(open) => toggleBlock(block.key, open)}
              readOnly={!canWrite}
              onChange={(row, status) => {
                if (status === "Approved") expectMove(row.client_id);
                return updateRequirement(row.id, { status });
              }}
            />
          ))}
        </div>
      )}
    </div>
  );
}
