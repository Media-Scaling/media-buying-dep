import { createFileRoute, Link } from "@tanstack/react-router";
import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useAccountManagers } from "@/features/management/queries";
import { requireCapabilityAccess } from "@/features/management/authorization";
import { useClientsData } from "@/features/portfolio/queries";
import {
  activeClientStatuses,
  clientStatusFor,
  clientStatusTone,
  useClientStatuses,
} from "@/features/portfolio/client-statuses";
import { portfolioKeys } from "@/features/portfolio/query-keys";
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
import { SearchX, Users } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { runWrite } from "@/lib/db";
import {
  CLIENT_NICHES,
  CLIENT_OFFERS,
  CLIENT_PHASES,
  amDisplayName,
  formatDate,
  isInactiveStatus,
  pct,
} from "@/lib/am";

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
  const { data: accountManagers } = useAccountManagers();
  const { data: clientStatuses } = useClientStatuses();
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("");
  const [priority, setPriority] = useState("");
  const [productFilter, setProductFilter] = useState("");
  const [phase, setPhase] = useState("");
  const [amFilter, setAmFilter] = useState("");
  const [sortKey, setSortKey] = useState<SortKey>("name");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("asc");
  const [selectedClientIds, setSelectedClientIds] = useState<Set<string>>(() => new Set());
  const [bulkStatusId, setBulkStatusId] = useState("");
  const [bulkUpdating, setBulkUpdating] = useState(false);
  const [visibleColumns, setVisibleColumns] = useState<OptionalColumn[]>(loadVisibleColumns);
  const visibleColumnSet = useMemo(() => new Set(visibleColumns), [visibleColumns]);
  const tableColumnCount = visibleColumns.length + 2;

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

  const amMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const am of accountManagers ?? []) map.set(am.id, amDisplayName(am));
    return map;
  }, [accountManagers]);

  const amName = useCallback(
    (id: string | null) => (id ? (amMap.get(id) ?? "Unassigned") : "Unassigned"),
    [amMap],
  );

  function toggleSort(key: SortKey) {
    if (sortKey === key) setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    else {
      setSortKey(key);
      setSortDir("asc");
    }
  }

  const rows = useMemo(() => {
    const filtered = (data ?? []).filter(({ client, progress }) => {
      const clientStatus = clientStatusFor(clientStatuses, client.status_id, client.status);
      if (status && clientStatus?.id !== status) return false;
      if (priority && client.offer !== priority) return false;
      if (productFilter && client.niche !== productFilter) return false;
      if (phase && progress.phase !== phase) return false;
      if (amFilter && (client.assigned_am_id ?? "") !== amFilter) return false;
      if (
        search &&
        !`${client.name} ${client.business ?? ""} ${client.niche ?? ""} ${clientStatus?.name ?? client.status}`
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
            dir * amName(a.client.assigned_am_id).localeCompare(amName(b.client.assigned_am_id))
          );
        case "priority":
          return dir * (a.client.offer ?? "").localeCompare(b.client.offer ?? "");
        case "product":
          return dir * (a.client.niche ?? "").localeCompare(b.client.niche ?? "");
        case "status":
          return (
            dir *
            ((clientStatusFor(clientStatuses, a.client.status_id, a.client.status)?.display_order ??
              999) -
              (clientStatusFor(clientStatuses, b.client.status_id, b.client.status)
                ?.display_order ?? 999))
          );
        case "phase":
          return dir * (phaseOrder(a.progress.phase) - phaseOrder(b.progress.phase));
        case "checklist":
          return (
            dir *
            (pct(a.progress.assets_done, a.progress.assets_total) -
              pct(b.progress.assets_done, b.progress.assets_total))
          );
        case "updated": {
          const ta = new Date(a.client.last_update).getTime();
          const tb = new Date(b.client.last_update).getTime();
          return dir * (ta - tb);
        }
        default:
          return 0;
      }
    });
  }, [
    data,
    status,
    priority,
    productFilter,
    phase,
    amFilter,
    search,
    sortKey,
    sortDir,
    amName,
    clientStatuses,
  ]);

  useEffect(() => {
    setSelectedClientIds(new Set());
  }, [status, priority, productFilter, phase, amFilter, search]);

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
      await queryClient.invalidateQueries({ queryKey: portfolioKeys.all });
      setSelectedClientIds(new Set());
      setBulkStatusId("");
    }
    setBulkUpdating(false);
  }

  const summary = useMemo(() => {
    // The list shows every client; the indicators count active accounts only.
    const all = (data ?? []).filter(({ client }) => !isInactiveStatus(client.status));
    const avg = all.length
      ? Math.round(
          all.reduce((s, r) => s + pct(r.progress.assets_done, r.progress.assets_total), 0) /
            all.length,
        )
      : 0;
    return {
      total: all.length,
      avg,
      live: all.filter((r) => ["Go live", "Optimize", "Scale"].includes(r.progress.phase)).length,
      notStarted: all.filter((r) => r.progress.assets_done === 0).length,
    };
  }, [data]);

  return (
    <div className="space-y-5">
      <PageBand
        eyebrow="Media Buying · Portfolio"
        title="Clients"
        description="Every ads client with its Client Partner, offer, stage and assets."
        actions={
          <>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="border border-white/20 text-white hover:bg-white/10 hover:text-white"
                >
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
            <Button
              asChild
              size="sm"
              variant="ghost"
              className="border border-white/20 text-white hover:bg-white/10 hover:text-white"
            >
              <Link to="/clients/import">Import CSV</Link>
            </Button>
            <Button asChild size="sm" className="bg-white text-[#0a1122] hover:bg-white/90">
              <Link to="/clients/new">Add client</Link>
            </Button>
          </>
        }
        stats={[
          {
            label: "Active clients",
            value: String(summary.total),
            hint: "paused and churn excluded",
          },
          { label: "Avg. assets approved", value: `${summary.avg}%`, hint: "of 9 assets" },
          { label: "Ads live", value: String(summary.live), hint: "stages 5-7" },
          {
            label: "No asset approved",
            value: String(summary.notStarted),
            hint: "0 of 9 approved",
          },
        ]}
      />

      <div className="flex flex-wrap items-center gap-2">
        <Input
          type="search"
          aria-label="Search clients"
          placeholder="Search name, business or niche"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className="h-9 w-full rounded-full bg-card px-4 sm:w-64"
        />
        <PillSelect
          label="Client Partner"
          value={amFilter}
          onChange={setAmFilter}
          allLabel="All Client Partners"
          options={(accountManagers ?? []).map((am) => ({
            value: am.id,
            label: amDisplayName(am),
          }))}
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
        <PillSelect
          label="Niche"
          value={productFilter}
          onChange={setProductFilter}
          allLabel="All niches"
          options={CLIENT_NICHES.map((value) => ({ value, label: value }))}
        />
        {(status || priority || productFilter || phase || amFilter || search) && (
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              setStatus("");
              setPriority("");
              setProductFilter("");
              setPhase("");
              setAmFilter("");
              setSearch("");
            }}
          >
            Clear
          </Button>
        )}
      </div>

      {selectedClientIds.size > 0 && (
        <div className="flex flex-wrap items-center gap-3 rounded-xl border border-primary/25 bg-primary-soft px-4 py-3">
          <p className="text-sm font-semibold text-primary">
            {selectedClientIds.size} client{selectedClientIds.size === 1 ? "" : "s"} selected
          </p>
          <select
            value={bulkStatusId}
            onChange={(event) => setBulkStatusId(event.target.value)}
            aria-label="New status for the selected clients"
            className="h-9 min-w-48 rounded-lg border border-input bg-card px-3 text-sm"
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

      <div className="overflow-x-auto rounded-xl border border-border bg-card">
        <table className="w-full min-w-[880px] text-sm">
          <thead className="border-b border-border text-left">
            <tr>
              <th className="w-10 px-3 py-2">
                <Checkbox
                  aria-label="Select all visible clients"
                  checked={allRowsSelected ? true : someRowsSelected ? "indeterminate" : false}
                  onCheckedChange={(checked) => toggleAllRows(checked === true)}
                />
              </th>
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
                      void queryClient.invalidateQueries({ queryKey: portfolioKeys.clients() })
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
                      description="Add the first ads client, or import the Client Management sheet as CSV."
                      action={
                        <div className="flex flex-wrap justify-center gap-2">
                          <Button asChild variant="cta">
                            <Link to="/clients/new">Add client</Link>
                          </Button>
                          <Button asChild variant="outline">
                            <Link to="/clients/import">Import CSV</Link>
                          </Button>
                        </div>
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
            {rows.map(({ client, progress }) => {
              const total = progress.assets_total;
              const clientStatus = clientStatusFor(clientStatuses, client.status_id, client.status);
              return (
                <tr
                  key={client.id}
                  className="border-b border-border transition-colors last:border-0 hover:bg-muted/60"
                >
                  <td className="px-3 py-3">
                    <Checkbox
                      aria-label={`Select ${client.name}`}
                      checked={selectedClientIds.has(client.id)}
                      onCheckedChange={(checked) => toggleClient(client.id, checked === true)}
                    />
                  </td>
                  <td className="px-3 py-3">
                    <div className="flex items-center gap-3">
                      <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-primary-soft text-[11px] font-bold text-primary">
                        {clientInitials(client.name)}
                      </span>
                      <span className="min-w-0">
                        <Link
                          to="/clients/$clientId"
                          params={{ clientId: client.id }}
                          className="block truncate font-bold hover:underline"
                        >
                          {client.business || client.name}
                        </Link>
                        <span className="block truncate text-xs text-muted-foreground">
                          {client.business ? client.name : "No business set"}
                        </span>
                      </span>
                    </div>
                  </td>
                  {visibleColumnSet.has("am") && (
                    <td className="px-3 py-3 text-muted-foreground">
                      {amName(client.assigned_am_id)}
                    </td>
                  )}
                  {visibleColumnSet.has("priority") && (
                    <td className="px-3 py-3">
                      {client.offer ? (
                        <Chip tone="bg-info-soft text-info">{client.offer}</Chip>
                      ) : (
                        "—"
                      )}
                    </td>
                  )}
                  {visibleColumnSet.has("product") && (
                    <td className="px-3 py-3 text-muted-foreground">{client.niche ?? "—"}</td>
                  )}
                  {visibleColumnSet.has("status") && (
                    <td className="px-3 py-3">
                      <Chip tone={clientStatusTone(clientStatus?.color)}>
                        {clientStatus?.name ?? client.status}
                      </Chip>
                    </td>
                  )}
                  {visibleColumnSet.has("phase") && (
                    <td className="px-3 py-3">
                      <span className="block text-[13px] font-medium">{progress.phase}</span>
                      <StageBar
                        phase={progress.phase}
                        stage={progress.stage_number}
                        className="mt-1 w-32"
                      />
                    </td>
                  )}
                  {visibleColumnSet.has("checklist") && (
                    <td className="px-3 py-3">
                      <AssetBar done={progress.assets_done} total={total} className="w-32" />
                    </td>
                  )}
                  {visibleColumnSet.has("updated") && (
                    <td className="px-3 py-3 font-mono text-xs text-muted-foreground">
                      {formatDate(client.last_update)}
                    </td>
                  )}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/** Iniciais do cliente para o quadradinho da primeira coluna. */
function clientInitials(name: string) {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  const first = parts[0]?.[0] ?? "?";
  const second = parts.length > 1 ? (parts[parts.length - 1]?.[0] ?? "") : "";
  return `${first}${second}`.toUpperCase();
}
