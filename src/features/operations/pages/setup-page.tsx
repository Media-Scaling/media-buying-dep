import { Link } from "@tanstack/react-router";
import { LayoutGrid, SearchX } from "lucide-react";
import { useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { EmptyState } from "@/components/app/empty-state";
import { PageBand } from "@/components/app/page-band";
import { QueryFeedback } from "@/components/app/query-feedback";
import { PillSelect, Segmented } from "@/components/app/segmented";
import { useAccountManagers } from "@/features/management/queries";
import { useClientsData } from "@/features/portfolio/queries";
import { amDisplayName } from "@/lib/am";
import { useUpdateAsset } from "../api/asset-mutations";
import { useSetupSummary } from "../api/setup-queries";
import { AssetsGrid } from "../components/assets-grid";
import { SETUP_STEPS } from "../model/setup";

type View = "all" | "attention" | "waiting" | "done";

/** Cross-client asset grid: every client against the 9 assets, editable in place. */
export function SetupPage() {
  const clientsQuery = useClientsData();
  const summaryQuery = useSetupSummary();
  const accountManagersQuery = useAccountManagers();
  const updateAsset = useUpdateAsset();
  const accountManagers = accountManagersQuery.data;

  const [search, setSearch] = useState("");
  const [cpFilter, setCpFilter] = useState("");
  const [view, setView] = useState<View>("all");

  // Churned clients left; paused ones stay visible (dimmed) like on the sheet.
  const clients = useMemo(
    () => (clientsQuery.data ?? []).filter(({ client }) => client.status !== "Churn"),
    [clientsQuery.data],
  );
  const byClient = useMemo(
    () => new Map((summaryQuery.data ?? []).map((setup) => [setup.client_id, setup])),
    [summaryQuery.data],
  );

  const cpName = useMemo(() => {
    const names = new Map((accountManagers ?? []).map((am) => [am.id, amDisplayName(am)]));
    return (id: string | null) => (id ? (names.get(id) ?? "Unassigned") : "Unassigned");
  }, [accountManagers]);

  const allRows = useMemo(
    () => clients.map(({ client }) => ({ client, setup: byClient.get(client.id) ?? null })),
    [clients, byClient],
  );

  const counts = useMemo(
    () => ({
      attention: allRows.filter((row) => (row.setup?.steps_issue ?? 0) > 0).length,
      waiting: allRows.filter((row) => SETUP_STEPS.some((step) => row.setup?.[step] === "Sent"))
        .length,
      done: allRows.filter((row) => (row.setup?.steps_ok ?? 0) === SETUP_STEPS.length).length,
      approved: allRows.reduce((sum, row) => sum + (row.setup?.steps_ok ?? 0), 0),
    }),
    [allRows],
  );

  const rows = useMemo(() => {
    const term = search.trim().toLowerCase();
    return allRows
      .filter(
        ({ client }) =>
          !term || `${client.name} ${client.business ?? ""}`.toLowerCase().includes(term),
      )
      .filter(({ client }) => !cpFilter || (client.assigned_am_id ?? "none") === cpFilter)
      .filter(({ setup }) => {
        if (view === "attention") return (setup?.steps_issue ?? 0) > 0;
        if (view === "waiting") return SETUP_STEPS.some((step) => setup?.[step] === "Sent");
        if (view === "done") return (setup?.steps_ok ?? 0) === SETUP_STEPS.length;
        return true;
      })
      .sort((a, b) =>
        (a.client.business || a.client.name).localeCompare(b.client.business || b.client.name),
      );
  }, [allRows, search, cpFilter, view]);

  const isLoading =
    clientsQuery.isPending || summaryQuery.isPending || accountManagersQuery.isPending;
  const isError = clientsQuery.isError || summaryQuery.isError || accountManagersQuery.isError;
  const totalCells = allRows.length * SETUP_STEPS.length;

  return (
    <div className="space-y-5">
      <PageBand
        eyebrow="Media Buying · Delivery"
        title="Assets"
        description="Every client against the 9 assets. Click a cell to change its status."
        stats={[
          { label: "Clients", value: String(allRows.length) },
          {
            label: "Assets approved",
            value: totalCells ? `${Math.round((counts.approved / totalCells) * 100)}%` : "0%",
            hint: `${counts.approved} of ${totalCells}`,
          },
          {
            label: "Waiting approval",
            value: String(counts.waiting),
            hint: "clients with a sent asset",
          },
          { label: "Not approved", value: String(counts.attention), hint: "clients to fix" },
        ]}
      />

      <div className="flex flex-wrap items-center gap-2">
        <Input
          type="search"
          aria-label="Search clients"
          placeholder="Search client or business"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          className="h-9 w-full rounded-full bg-card px-4 sm:w-60"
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
          label="Show"
          value={view}
          onChange={(value) => setView(value as View)}
          options={[
            { value: "all", label: "All", count: allRows.length },
            { value: "waiting", label: "Waiting approval", count: counts.waiting },
            { value: "attention", label: "Not approved", count: counts.attention },
            { value: "done", label: "All 9 approved", count: counts.done },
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
            void accountManagersQuery.refetch();
          }}
          retrying={clientsQuery.isFetching || summaryQuery.isFetching}
        />
      ) : isLoading ? (
        <div
          className="h-80 animate-pulse rounded-xl border border-border bg-card"
          aria-busy="true"
          aria-label="Loading assets"
        />
      ) : allRows.length === 0 ? (
        <section className="rounded-xl border border-border bg-card">
          <EmptyState
            icon={LayoutGrid}
            title="No assets to track yet"
            description="Each new client gets the 9 assets automatically: intro deck, landing and TY page, VSL script, VSL recorded, TY video, emails, ad creatives, iClosed and ad account."
            action={
              <Button asChild variant="cta">
                <Link to="/clients/new">Add client</Link>
              </Button>
            }
          />
        </section>
      ) : rows.length === 0 ? (
        <section className="rounded-xl border border-border bg-card">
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
          cpName={cpName}
          onChange={(clientId, asset, status) => updateAsset(clientId, asset, { status })}
        />
      )}
    </div>
  );
}
