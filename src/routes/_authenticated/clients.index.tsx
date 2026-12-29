import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useId, useMemo, useState } from "react";
import { requireCapabilityAccess } from "@/features/management/authorization";
import { canAccess } from "@/features/management/access-control";
import { useCanCreateClient, useCanWrite, useCurrentProfile } from "@/features/management/queries";
import { useClientsData } from "@/features/portfolio/queries";
import {
  activeClientStatuses,
  clientStatusFor,
  clientStatusTone,
  useClientStatuses,
} from "@/features/portfolio/client-statuses";
import { portfolioKeys } from "@/features/portfolio/query-keys";
import { useClientPartnersWithUserNames } from "@/features/portfolio/client-partners";
import { useNiches } from "@/features/portfolio/niches";
import { invalidateAfterWrite } from "@/features/data-sync";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Chip } from "@/components/app/chip";
import { SortableTh } from "@/components/app/sortable-th";
import { EmptyState } from "@/components/app/empty-state";
import { PageBand } from "@/components/app/page-band";
import { AssetBar, StageBar } from "@/components/app/progress-bars";
import { PillSelect } from "@/components/app/segmented";
import { QueryFeedback } from "@/components/app/query-feedback";
import { PeriodControls } from "@/components/app/period-controls";
import { usePeriodState } from "@/components/app/use-period-state";
import { useIsDesktop } from "@/hooks/use-is-desktop";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import { parsePeriodSearch, type PeriodSearch } from "@/features/media-buying/period-search";
import { ClientInspector } from "@/features/portfolio/components/client-inspector";
import { cn } from "@/lib/utils";
import { SearchX, Users } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { runWrite } from "@/lib/db";
import { prefetchClientsList } from "@/features/route-prefetch";
import { patchClientsInCache } from "@/features/portfolio/client-cache";
import {
  CLIENT_OFFERS,
  CLIENT_PHASES,
  clientPartnerFilterOptions,
  cpDisplayName,
  nicheFilterOptions,
  formatDate,
} from "@/lib/am";

type ClientsSearch = PeriodSearch & {
  /** Client shown in the inspector. */
  client?: string | undefined;
};

export const Route = createFileRoute("/_authenticated/clients/")({
  head: () => ({
    meta: [
      { title: "Client portfolio | Media Buying Hub" },
      {
        name: "description",
        content:
          "Client list with delivery stage, asset progress and filters by status, offer, niche and stage.",
      },
      { property: "og:title", content: "Client portfolio | Media Buying Hub" },
      {
        property: "og:description",
        content: "Client list with delivery stage and asset progress.",
      },
    ],
  }),
  beforeLoad: requireCapabilityAccess("portfolio.view"),
  // Starts the screen's queries on hover or navigation; never waits (C22).
  loader: ({ context }) => prefetchClientsList(context.queryClient),
  // Period, compare, Partner / Niche and the selected client live in the URL.
  validateSearch: (search: Record<string, unknown>): ClientsSearch => {
    const out: ClientsSearch = parsePeriodSearch(search);
    const client = typeof search["client"] === "string" ? search["client"] : "";
    if (/^[A-Za-z0-9-]{1,64}$/.test(client)) out.client = client;
    return out;
  },
  component: ClientsPage,
});

// Column keys kept from the previous app: priority = offer, product = niche,
// phase = stage n of 7, checklist = assets approved of 9, updated = last update.
type SortKey =
  "name" | "am" | "priority" | "product" | "status" | "phase" | "checklist" | "updated";
type OptionalColumn = Exclude<SortKey, "name">;

const CLIENT_COLUMNS: Array<{ key: OptionalColumn; label: string }> = [
  { key: "am", label: "CP" },
  { key: "priority", label: "Offer" },
  { key: "product", label: "Niche" },
  { key: "status", label: "Status" },
  { key: "phase", label: "Stage" },
  { key: "checklist", label: "Assets" },
  { key: "updated", label: "Last update" },
];
const DEFAULT_CLIENT_COLUMNS = CLIENT_COLUMNS.map((column) => column.key);
const CLIENT_COLUMNS_STORAGE_KEY = "ms-clients.visible-columns.v3";

const phaseOrder = (phase: string) =>
  CLIENT_PHASES.indexOf(phase as (typeof CLIENT_PHASES)[number]);

function loadVisibleColumns(): OptionalColumn[] {
  if (typeof window === "undefined") return DEFAULT_CLIENT_COLUMNS;
  try {
    const stored = JSON.parse(window.localStorage.getItem(CLIENT_COLUMNS_STORAGE_KEY) ?? "null");
    if (!Array.isArray(stored)) return DEFAULT_CLIENT_COLUMNS;
    const allowed = new Set<OptionalColumn>(DEFAULT_CLIENT_COLUMNS);
    return stored.filter((column): column is OptionalColumn => allowed.has(column));
  } catch {
    return DEFAULT_CLIENT_COLUMNS;
  }
}

function persistVisibleColumns(columns: OptionalColumn[] | null) {
  try {
    if (columns) window.localStorage.setItem(CLIENT_COLUMNS_STORAGE_KEY, JSON.stringify(columns));
    else window.localStorage.removeItem(CLIENT_COLUMNS_STORAGE_KEY);
  } catch {
    // The table still works when browser storage is unavailable.
  }
}

function ClientsPage() {
  const queryClient = useQueryClient();
  const { data, isLoading, error } = useClientsData();
  const { data: clientStatuses } = useClientStatuses();
  const { data: clientPartners } = useClientPartnersWithUserNames();
  const { data: niches } = useNiches();
  const { data: profile } = useCurrentProfile();
  // Viewer: no selection column, bulk status, Add client or Import.
  const canWrite = useCanWrite();
  const canCreateClient = useCanCreateClient();
  const canImport = canWrite && canAccess(profile?.role, "portfolio.import");
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("");
  const [priority, setPriority] = useState("");
  const [phase, setPhase] = useState("");
  // Partner and Niche are shared with Overview and Reports through the URL.
  const period = usePeriodState({ allowNone: true });
  const { client: selectedClientId } = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  const isDesktop = useIsDesktop();
  const inspectorTitleId = useId();
  const [sortKey, setSortKey] = useState<SortKey>("name");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("asc");
  const [selectedClientIds, setSelectedClientIds] = useState<Set<string>>(() => new Set());
  const [bulkStatusId, setBulkStatusId] = useState("");
  const [bulkUpdating, setBulkUpdating] = useState(false);
  const [visibleColumns, setVisibleColumns] = useState<OptionalColumn[]>(loadVisibleColumns);
  const visibleColumnSet = useMemo(() => new Set(visibleColumns), [visibleColumns]);
  const tableColumnCount = visibleColumns.length + (canWrite ? 2 : 1);

  function setColumnVisible(column: OptionalColumn, visible: boolean) {
    if (!visible && sortKey === column) {
      setSortKey("name");
      setSortDir("asc");
    }
    setVisibleColumns((current) => {
      const next = visible
        ? DEFAULT_CLIENT_COLUMNS.filter((key) => key === column || current.includes(key))
        : current.filter((key) => key !== column);
      persistVisibleColumns(next);
      return next;
    });
  }

  function resetColumns() {
    persistVisibleColumns(null);
    setVisibleColumns(DEFAULT_CLIENT_COLUMNS);
  }

  const cpOptions = useMemo(
    () =>
      clientPartnerFilterOptions(
        clientPartners,
        (data ?? []).map(({ client }) => client.client_partner_id),
      ),
    [clientPartners, data],
  );
  const nicheOptions = useMemo(
    () =>
      nicheFilterOptions(
        niches,
        (data ?? []).map(({ client }) => client.niche_id),
      ),
    [niches, data],
  );

  function toggleSort(key: SortKey) {
    if (sortKey === key) setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    else {
      setSortKey(key);
      setSortDir("asc");
    }
  }

  const rows = useMemo(() => {
    const filtered = (data ?? []).filter(({ client, overview }) => {
      const clientStatus = clientStatusFor(clientStatuses, client.status_id);
      if (status && clientStatus?.id !== status) return false;
      if (priority && client.offer !== priority) return false;
      if (!period.matchesClient(client)) return false;
      if (phase && overview.phase !== phase) return false;
      if (
        search &&
        !`${client.name} ${client.business ?? ""} ${overview.niche_name ?? ""} ${overview.status_name}`
          .toLowerCase()
          .includes(search.toLowerCase())
      )
        return false;
      return true;
    });
    const dir = sortDir === "asc" ? 1 : -1;
    return [...filtered].sort((a, b) => {
      switch (sortKey) {
        case "name":
          return dir * a.client.name.localeCompare(b.client.name);
        case "am":
          return (
            dir *
            cpDisplayName(a.client.client_partner).localeCompare(
              cpDisplayName(b.client.client_partner),
            )
          );
        case "priority":
          return dir * (a.client.offer ?? "").localeCompare(b.client.offer ?? "");
        case "product":
          return dir * (a.overview.niche_name ?? "").localeCompare(b.overview.niche_name ?? "");
        case "status":
          return (
            dir *
            ((clientStatusFor(clientStatuses, a.client.status_id)?.display_order ?? 999) -
              (clientStatusFor(clientStatuses, b.client.status_id)?.display_order ?? 999))
          );
        case "phase":
          return dir * (phaseOrder(a.overview.phase) - phaseOrder(b.overview.phase));
        case "checklist":
          return dir * (a.overview.assets_pct - b.overview.assets_pct);
        case "updated": {
          const ta = new Date(a.client.last_update).getTime();
          const tb = new Date(b.client.last_update).getTime();
          return dir * (ta - tb);
        }
        default:
          return 0;
      }
    });
  }, [data, status, priority, period, phase, search, sortKey, sortDir, clientStatuses]);

  useEffect(() => {
    setSelectedClientIds(new Set());
  }, [status, priority, period.partner, period.niche, phase, search]);

  const allRowsSelected =
    rows.length > 0 && rows.every(({ client }) => selectedClientIds.has(client.id));
  const someRowsSelected = rows.some(({ client }) => selectedClientIds.has(client.id));

  function toggleAllRows(selected: boolean) {
    setSelectedClientIds(selected ? new Set(rows.map(({ client }) => client.id)) : new Set());
  }

  function toggleClient(clientId: string, selected: boolean) {
    setSelectedClientIds((current) => {
      const next = new Set(current);
      if (selected) next.add(clientId);
      else next.delete(clientId);
      return next;
    });
  }

  async function applyBulkStatus() {
    const targetStatus = activeClientStatuses(clientStatuses).find(
      (clientStatus) => clientStatus.id === bulkStatusId,
    );
    if (!targetStatus || selectedClientIds.size === 0) return;
    if (
      !window.confirm(
        `Change ${selectedClientIds.size} client${selectedClientIds.size === 1 ? "" : "s"} to ${targetStatus.name}?`,
      )
    ) {
      return;
    }

    setBulkUpdating(true);
    // Optimistic (C22): the rows show the new status at once; a failed write restores them.
    const rollback = await patchClientsInCache(queryClient, [...selectedClientIds], {
      status_id: targetStatus.id,
    });
    const ok = await runWrite(
      supabase
        .from("clients")
        .update({ status_id: targetStatus.id })
        .in("id", [...selectedClientIds]),
      {
        error: "Couldn't update the selected clients",
        success: `${selectedClientIds.size} client${selectedClientIds.size === 1 ? "" : "s"} updated`,
      },
    );
    if (ok) {
      void invalidateAfterWrite(queryClient, "clients");
      setSelectedClientIds(new Set());
      setBulkStatusId("");
    } else {
      rollback();
    }
    setBulkUpdating(false);
  }

  const selectedRow = selectedClientId
    ? ((data ?? []).find(({ client }) => client.id === selectedClientId)?.overview ?? null)
    : null;

  function selectClient(clientId: string | null) {
    void navigate({
      // Opening or closing the inspector only changes the search params; keep the
      // list where it is instead of the router's default jump to the top.
      resetScroll: false,
      search: (previous) => {
        const next = { ...previous };
        if (clientId) next.client = clientId;
        else delete next.client;
        return next;
      },
    });
  }

  const summary = useMemo(() => {
    // The list shows every client; the indicators count active accounts only.
    const all = (data ?? []).filter(({ overview }) => !overview.is_inactive);
    const pipeline = (data ?? []).filter(({ overview }) => overview.in_pipeline).length;
    const avg = all.length
      ? Math.round(all.reduce((s, r) => s + r.overview.assets_pct, 0) / all.length)
      : 0;
    return {
      total: all.length,
      pipeline,
      avg,
      live: all.filter((r) => r.overview.ads_live).length,
      notStarted: all.filter((r) => r.overview.assets_done === 0).length,
    };
  }, [data]);

  return (
    <div className="space-y-6">
      <PageBand
        title="Clients"
        description="Every ads client with its Client Partner, offer, stage and assets."
        actions={
          <>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button type="button" variant="secondary">
                  Columns
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-44">
                <DropdownMenuLabel>Visible columns</DropdownMenuLabel>
                <DropdownMenuSeparator />
                <DropdownMenuCheckboxItem checked disabled>
                  Client
                </DropdownMenuCheckboxItem>
                {CLIENT_COLUMNS.map((column) => (
                  <DropdownMenuCheckboxItem
                    key={column.key}
                    checked={visibleColumnSet.has(column.key)}
                    onCheckedChange={(checked) => setColumnVisible(column.key, checked === true)}
                    onSelect={(event) => event.preventDefault()}
                  >
                    {column.label}
                  </DropdownMenuCheckboxItem>
                ))}
                <DropdownMenuSeparator />
                <DropdownMenuItem onSelect={resetColumns}>Reset to default</DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
            {canImport && (
              <Button asChild variant="secondary">
                <Link to="/clients/import">Import</Link>
              </Button>
            )}
          </>
        }
        stats={[
          {
            label: "Active clients",
            value: String(summary.total),
            hint: `of ${summary.pipeline} in pipeline, ${summary.pipeline - summary.total} paused`,
          },
          {
            label: "Avg. assets approved",
            value: `${summary.avg}%`,
            hint: "of each client's requirements",
          },
          { label: "Ads live", value: String(summary.live), hint: "stages 5-7" },
          {
            label: "No asset approved",
            value: String(summary.notStarted),
            hint: "active clients",
          },
        ]}
      />

      <div className="flex flex-wrap items-center gap-2">
        <Input
          type="search"
          aria-label="Search clients"
          placeholder="Filter by name, business or niche"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className="h-8 w-full rounded-lg bg-fill shadow-none sm:w-64 dark:bg-fill"
        />
        <PeriodControls
          state={period}
          allowNone
          partnerOptions={cpOptions}
          nicheOptions={nicheOptions}
        />
        <PillSelect
          label="Stage"
          value={phase}
          onChange={setPhase}
          allLabel="All stages"
          options={CLIENT_PHASES.map((value, index) => ({
            value,
            label: value === "Paused" ? value : `${index + 1} ${value}`,
          }))}
        />
        <PillSelect
          label="Status"
          value={status}
          onChange={setStatus}
          allLabel="All statuses"
          options={(clientStatuses ?? []).map((clientStatus) => ({
            value: clientStatus.id,
            label: `${clientStatus.name}${clientStatus.is_active ? "" : " (archived)"}`,
          }))}
        />
        <PillSelect
          label="Offer"
          value={priority}
          onChange={setPriority}
          allLabel="All offers"
          options={CLIENT_OFFERS.map((value) => ({ value, label: value }))}
        />
        {(status || priority || period.partner || period.niche || phase || search) && (
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              setStatus("");
              setPriority("");
              setPhase("");
              period.update({ partner: "", niche: "" });
              setSearch("");
            }}
          >
            Clear
          </Button>
        )}
      </div>

      {canWrite && selectedClientIds.size > 0 && (
        <div className="flex flex-wrap items-center gap-2 rounded-lg bg-primary-soft px-4 py-3">
          <p className="text-sm font-semibold text-primary">
            {selectedClientIds.size} client{selectedClientIds.size === 1 ? "" : "s"} selected
          </p>
          <select
            value={bulkStatusId}
            onChange={(event) => setBulkStatusId(event.target.value)}
            aria-label="New status for the selected clients"
            className="h-8 min-w-48 rounded-lg border border-input bg-card px-2.5 text-sm"
          >
            <option value="">Choose new status</option>
            {activeClientStatuses(clientStatuses).map((clientStatus) => (
              <option key={clientStatus.id} value={clientStatus.id}>
                {clientStatus.name}
              </option>
            ))}
          </select>
          <Button
            type="button"
            size="sm"
            onClick={() => void applyBulkStatus()}
            disabled={!bulkStatusId || bulkUpdating}
          >
            {bulkUpdating ? "Updating..." : "Apply status"}
          </Button>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            onClick={() => setSelectedClientIds(new Set())}
            disabled={bulkUpdating}
          >
            Clear selection
          </Button>
        </div>
      )}

      <div
        className={cn(
          selectedRow && isDesktop && "grid grid-cols-[minmax(0,1fr)_360px] items-start gap-6",
        )}
      >
        <div className="min-w-0 overflow-x-auto rounded-xl bg-card shadow-card">
          <table className="w-full min-w-[880px] text-sm">
            <thead className="border-b border-separator bg-sunk text-left">
              <tr>
                {canWrite && (
                  <th className="h-9 w-10 px-3">
                    <Checkbox
                      aria-label="Select all visible clients"
                      checked={allRowsSelected ? true : someRowsSelected ? "indeterminate" : false}
                      onCheckedChange={(checked) => toggleAllRows(checked === true)}
                    />
                  </th>
                )}
                <SortableTh
                  label="Client"
                  sortKey="name"
                  currentKey={sortKey}
                  dir={sortDir}
                  onSort={toggleSort}
                />
                {visibleColumnSet.has("am") && (
                  <SortableTh
                    label="CP"
                    sortKey="am"
                    currentKey={sortKey}
                    dir={sortDir}
                    onSort={toggleSort}
                  />
                )}
                {visibleColumnSet.has("priority") && (
                  <SortableTh
                    label="Offer"
                    sortKey="priority"
                    currentKey={sortKey}
                    dir={sortDir}
                    onSort={toggleSort}
                  />
                )}
                {visibleColumnSet.has("product") && (
                  <SortableTh
                    label="Niche"
                    sortKey="product"
                    currentKey={sortKey}
                    dir={sortDir}
                    onSort={toggleSort}
                  />
                )}
                {visibleColumnSet.has("status") && (
                  <SortableTh
                    label="Status"
                    sortKey="status"
                    currentKey={sortKey}
                    dir={sortDir}
                    onSort={toggleSort}
                  />
                )}
                {visibleColumnSet.has("phase") && (
                  <SortableTh
                    label="Stage"
                    sortKey="phase"
                    currentKey={sortKey}
                    dir={sortDir}
                    onSort={toggleSort}
                  />
                )}
                {visibleColumnSet.has("checklist") && (
                  <SortableTh
                    label="Assets"
                    sortKey="checklist"
                    currentKey={sortKey}
                    dir={sortDir}
                    onSort={toggleSort}
                  />
                )}
                {visibleColumnSet.has("updated") && (
                  <SortableTh
                    label="Last update"
                    sortKey="updated"
                    currentKey={sortKey}
                    dir={sortDir}
                    onSort={toggleSort}
                  />
                )}
              </tr>
            </thead>
            <tbody>
              {isLoading && (
                <tr>
                  <td colSpan={tableColumnCount} className="px-4 py-6">
                    <QueryFeedback
                      error={false}
                      loadingLabel="Loading clients..."
                      errorLabel=""
                      onRetry={() => undefined}
                    />
                  </td>
                </tr>
              )}
              {error && (
                <tr>
                  <td colSpan={tableColumnCount} className="px-4 py-6">
                    <QueryFeedback
                      error
                      loadingLabel=""
                      errorLabel="Couldn't load clients."
                      onRetry={() =>
                        void queryClient.invalidateQueries({ queryKey: portfolioKeys.overview() })
                      }
                    />
                  </td>
                </tr>
              )}
              {!isLoading && !error && !rows.length && (
                <tr>
                  <td colSpan={tableColumnCount}>
                    {(data ?? []).length === 0 ? (
                      <EmptyState
                        icon={Users}
                        title="No clients yet"
                        description={
                          canCreateClient
                            ? "Add the first ads client, or import the Client Management sheet as CSV."
                            : "Clients appear here once the Media Buying team adds them."
                        }
                        action={
                          canCreateClient ? (
                            <div className="flex flex-wrap justify-center gap-2">
                              <Button asChild variant="cta">
                                <Link to="/clients/new">Add client</Link>
                              </Button>
                              {canImport && (
                                <Button asChild variant="outline">
                                  <Link to="/clients/import">Import CSV</Link>
                                </Button>
                              )}
                            </div>
                          ) : undefined
                        }
                      />
                    ) : (
                      <EmptyState
                        compact
                        icon={SearchX}
                        title="No clients match"
                        description="Change the search or clear the filters."
                      />
                    )}
                  </td>
                </tr>
              )}
              {rows.map(({ client, overview }) => {
                const total = overview.assets_total;
                const clientStatus = clientStatusFor(clientStatuses, client.status_id);
                return (
                  <tr
                    key={client.id}
                    onClick={(event) => {
                      // Checkbox, links and buttons keep their own action.
                      if (
                        (event.target as HTMLElement).closest("a, button, input, [role=checkbox]")
                      )
                        return;
                      selectClient(client.id);
                    }}
                    className={cn(
                      "cursor-pointer border-b border-separator transition-colors last:border-0",
                      client.id === selectedClientId ? "bg-primary-soft" : "hover:bg-muted/40",
                    )}
                  >
                    {canWrite && (
                      <td className="px-3 py-2.5">
                        <Checkbox
                          aria-label={`Select ${client.name}`}
                          checked={selectedClientIds.has(client.id)}
                          onCheckedChange={(checked) => toggleClient(client.id, checked === true)}
                        />
                      </td>
                    )}
                    <td className="px-3 py-2.5">
                      <div className="flex items-center gap-3">
                        <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-primary-soft text-[11px] font-bold text-primary">
                          {clientInitials(client.name)}
                        </span>
                        <span className="min-w-0">
                          <button
                            type="button"
                            onClick={() => selectClient(client.id)}
                            aria-pressed={client.id === selectedClientId}
                            aria-label={`Show details of ${client.business || client.name}`}
                            className="block max-w-full truncate rounded-sm text-left font-bold hover:underline focus-visible:ring-[3px] focus-visible:ring-ring focus-visible:outline-none"
                          >
                            {client.business || client.name}
                          </button>
                          <span className="block truncate text-xs text-muted-foreground">
                            {client.business ? client.name : "No business set"}
                          </span>
                        </span>
                      </div>
                    </td>
                    {visibleColumnSet.has("am") && (
                      <td className="px-3 py-2.5 text-muted-foreground">
                        {cpDisplayName(client.client_partner)}
                      </td>
                    )}
                    {visibleColumnSet.has("priority") && (
                      <td className="px-3 py-2.5">
                        {client.offer ? (
                          <Chip tone="bg-info-soft text-info">{client.offer}</Chip>
                        ) : (
                          "—"
                        )}
                      </td>
                    )}
                    {visibleColumnSet.has("product") && (
                      <td className="px-3 py-2.5 text-muted-foreground">
                        {overview.niche_name ?? "—"}
                      </td>
                    )}
                    {visibleColumnSet.has("status") && (
                      <td className="px-3 py-2.5">
                        <Chip tone={clientStatusTone(clientStatus?.color)}>
                          {clientStatus?.name ?? overview.status_name}
                        </Chip>
                      </td>
                    )}
                    {visibleColumnSet.has("phase") && (
                      <td className="px-3 py-2.5">
                        <span className="block text-[13px] font-medium">{overview.phase}</span>
                        <StageBar
                          phase={overview.phase}
                          stage={overview.stage_number}
                          className="mt-1 w-32"
                        />
                      </td>
                    )}
                    {visibleColumnSet.has("checklist") && (
                      <td className="px-3 py-2.5">
                        <AssetBar done={overview.assets_done} total={total} className="w-32" />
                      </td>
                    )}
                    {visibleColumnSet.has("updated") && (
                      <td className="px-3 py-2.5 text-muted-foreground tabular-nums">
                        {formatDate(client.last_update)}
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        {selectedRow && isDesktop && (
          <aside
            aria-labelledby={inspectorTitleId}
            onKeyDown={(event) => {
              if (event.key === "Escape") selectClient(null);
            }}
            className="sticky top-[76px] max-h-[calc(100vh-92px)] overflow-y-auto rounded-xl bg-card p-4 shadow-card sm:p-5"
          >
            <ClientInspector
              row={selectedRow}
              period={period}
              canWrite={canWrite}
              onClose={() => selectClient(null)}
              titleId={inspectorTitleId}
            />
          </aside>
        )}
      </div>

      {isDesktop === false && (
        <Sheet
          open={Boolean(selectedRow)}
          onOpenChange={(open) => {
            if (!open) selectClient(null);
          }}
        >
          <SheetContent side="right" className="w-full overflow-y-auto pt-12 sm:max-w-md">
            <SheetTitle className="sr-only">Client details</SheetTitle>
            {selectedRow && (
              <ClientInspector row={selectedRow} period={period} canWrite={canWrite} />
            )}
          </SheetContent>
        </Sheet>
      )}
    </div>
  );
}

/** Client initials for the small tile in the first column. */
function clientInitials(name: string) {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  const first = parts[0]?.[0] ?? "?";
  const second = parts.length > 1 ? (parts[parts.length - 1]?.[0] ?? "") : "";
  return `${first}${second}`.toUpperCase();
}
