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
import { usePublishedChecklistDefinition } from "@/features/process/queries";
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
import { FilterSelect } from "@/components/app/selects";
import { SortableTh } from "@/components/app/sortable-th";
import { SummaryCard } from "@/components/app/summary-card";
import { supabase } from "@/integrations/supabase/client";
import { runWrite } from "@/lib/db";
import {
  CLIENT_PRIORITY,
  ClientPriority,
  amDisplayName,
  formatDate,
  isInactiveStatus,
  pct,
  priorityTone,
} from "@/lib/am";

export const Route = createFileRoute("/_authenticated/clients/")({
  head: () => ({
    meta: [
      { title: "Client portfolio | Media Buying Hub" },
      {
        name: "description",
        content:
          "Client list, onboarding checklist progress, and filters by status, priority and product.",
      },
      { property: "og:title", content: "Client portfolio | Media Buying Hub" },
      { property: "og:description", content: "Client list and onboarding checklist progress." },
    ],
  }),
  beforeLoad: requireCapabilityAccess("portfolio.view"),
  component: ClientsPage,
});

type SortKey =
  "name" | "am" | "priority" | "product" | "status" | "phase" | "checklist" | "updated";
type OptionalColumn = Exclude<SortKey, "name">;

const CLIENT_COLUMNS: Array<{ key: OptionalColumn; label: string }> = [
  { key: "am", label: "AM" },
  { key: "priority", label: "Priority" },
  { key: "product", label: "Product" },
  { key: "status", label: "Status" },
  { key: "phase", label: "Phase" },
  { key: "checklist", label: "Checklist" },
  { key: "updated", label: "Updated" },
];
const DEFAULT_CLIENT_COLUMNS = CLIENT_COLUMNS.map((column) => column.key);
const CLIENT_COLUMNS_STORAGE_KEY = "ms-clients.visible-columns.v2";

const PRIORITY_ORDER: Record<ClientPriority, number> = { Critical: 0, High: 1, Medium: 2, Low: 3 };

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
  const { data: checklistDefinition } = usePublishedChecklistDefinition();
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
  const checklistPhases = useMemo(() => checklistDefinition?.phases ?? [], [checklistDefinition]);
  const finalPhase = checklistPhases.at(-1)?.phaseOrder ?? 0;
  const productOptions = useMemo(
    () =>
      [
        ...new Set((data ?? []).map(({ client }) => client.primary_product_name).filter(Boolean)),
      ].sort() as string[],
    [data],
  );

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
      if (priority && client.priority !== priority) return false;
      if (productFilter && client.primary_product_name !== productFilter) return false;
      if (phase && progress.current_phase !== Number(phase)) return false;
      if (amFilter && (client.assigned_am_id ?? "") !== amFilter) return false;
      if (
        search &&
        !`${client.name} ${client.store_name ?? ""} ${client.email ?? ""} ${client.primary_product_name ?? ""} ${clientStatus?.name ?? client.status}`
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
          return dir * (PRIORITY_ORDER[a.client.priority] - PRIORITY_ORDER[b.client.priority]);
        case "product":
          return (
            dir *
            (a.client.primary_product_name ?? "").localeCompare(b.client.primary_product_name ?? "")
          );
        case "status":
          return (
            dir *
            ((clientStatusFor(clientStatuses, a.client.status_id, a.client.status)?.display_order ??
              999) -
              (clientStatusFor(clientStatuses, b.client.status_id, b.client.status)
                ?.display_order ?? 999))
          );
        case "phase":
          return dir * (a.progress.current_phase - b.progress.current_phase);
        case "checklist":
          return (
            dir *
            (pct(a.progress.done_count, a.progress.total_count) -
              pct(b.progress.done_count, b.progress.total_count))
          );
        case "updated": {
          const ta = new Date(a.progress.last_checklist_update ?? a.client.updated_at).getTime();
          const tb = new Date(b.progress.last_checklist_update ?? b.client.updated_at).getTime();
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
          all.reduce((s, r) => s + pct(r.progress.done_count, r.progress.total_count), 0) /
            all.length,
        )
      : 0;
    return {
      total: all.length,
      avg,
      finalPhase: finalPhase
        ? all.filter((r) => r.progress.current_phase === finalPhase).length
        : 0,
      notStarted: all.filter((r) => r.progress.done_count === 0).length,
    };
  }, [data, finalPhase]);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-[26px] font-extrabold tracking-[-0.042em]">Client portfolio</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Onboarding/launch progress for each account.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button type="button" size="sm" variant="outline">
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
          <Button asChild size="sm" variant="outline">
            <Link to="/clients/import">Import CSV</Link>
          </Button>
          <Button asChild size="sm">
            <Link to="/clients/new">Add client</Link>
          </Button>
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <SummaryCard
          label="Active clients"
          value={String(summary.total)}
          hint="inactive not counted"
        />
        <SummaryCard
          label="Avg. completion"
          value={`${summary.avg}%`}
          hint={`average across ${checklistDefinition?.itemCount ?? 0} active checklist items`}
        />
        <SummaryCard
          label="In final phase"
          value={String(summary.finalPhase)}
          hint={finalPhase ? `phase ${finalPhase}` : "no active phases"}
        />
        <SummaryCard label="Not started" value={String(summary.notStarted)} hint="0 items done" />
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <Input
          placeholder="Search by name, store or email"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className="h-9 w-64"
        />
        <select
          value={status}
          onChange={(event) => setStatus(event.target.value)}
          className="h-9 rounded-md border border-input bg-background px-2 text-sm"
        >
          <option value="">Status: all</option>
          {(clientStatuses ?? []).map((clientStatus) => (
            <option key={clientStatus.id} value={clientStatus.id}>
              {clientStatus.name}
              {clientStatus.is_active ? "" : " (archived)"}
            </option>
          ))}
        </select>
        <FilterSelect
          value={priority}
          onChange={setPriority}
          options={CLIENT_PRIORITY}
          placeholder="Priority"
        />
        <FilterSelect
          value={productFilter}
          onChange={setProductFilter}
          options={productOptions}
          placeholder="Product"
        />
        <select
          value={phase}
          onChange={(e) => setPhase(e.target.value)}
          className="h-9 rounded-md border border-input bg-background px-2 text-sm"
        >
          <option value="">Phase: all</option>
          {checklistPhases.map((checklistPhase) => (
            <option key={checklistPhase.id} value={checklistPhase.phaseOrder}>
              {checklistPhase.phaseOrder}. {checklistPhase.phaseName}
            </option>
          ))}
        </select>
        <select
          value={amFilter}
          onChange={(e) => setAmFilter(e.target.value)}
          className="h-9 rounded-md border border-input bg-background px-2 text-sm"
        >
          <option value="">AM: all</option>
          {(accountManagers ?? []).map((am) => (
            <option key={am.id} value={am.id}>
              {amDisplayName(am)}
            </option>
          ))}
        </select>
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
        <div className="flex flex-wrap items-center gap-3 rounded-xl border border-primary/20 bg-primary-soft px-4 py-3">
          <p className="text-sm font-semibold text-primary">
            {selectedClientIds.size} client{selectedClientIds.size === 1 ? "" : "s"} selected
          </p>
          <select
            value={bulkStatusId}
            onChange={(event) => setBulkStatusId(event.target.value)}
            className="h-9 min-w-48 rounded-md border border-input bg-background px-2 text-sm"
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
        <table className="w-full text-sm">
          <thead className="border-b border-border text-left text-[11px] uppercase tracking-[0.06em] text-muted-foreground">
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
                  label="AM"
                  sortKey="am"
                  currentKey={sortKey}
                  dir={sortDir}
                  onSort={toggleSort}
                />
              )}
              {visibleColumnSet.has("priority") && (
                <SortableTh
                  label="Priority"
                  sortKey="priority"
                  currentKey={sortKey}
                  dir={sortDir}
                  onSort={toggleSort}
                />
              )}
              {visibleColumnSet.has("product") && (
                <SortableTh
                  label="Product"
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
                  label="Phase"
                  sortKey="phase"
                  currentKey={sortKey}
                  dir={sortDir}
                  onSort={toggleSort}
                />
              )}
              {visibleColumnSet.has("checklist") && (
                <SortableTh
                  label="Checklist"
                  sortKey="checklist"
                  currentKey={sortKey}
                  dir={sortDir}
                  onSort={toggleSort}
                />
              )}
              {visibleColumnSet.has("updated") && (
                <SortableTh
                  label="Updated"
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
                <td
                  colSpan={tableColumnCount}
                  className="px-3 py-6 text-center text-muted-foreground"
                >
                  Loading...
                </td>
              </tr>
            )}
            {error && (
              <tr>
                <td colSpan={tableColumnCount} className="px-3 py-6 text-center text-destructive">
                  Couldn't load clients.
                </td>
              </tr>
            )}
            {!isLoading && !rows.length && (
              <tr>
                <td
                  colSpan={tableColumnCount}
                  className="px-3 py-6 text-center text-muted-foreground"
                >
                  No clients found.
                </td>
              </tr>
            )}
            {rows.map(({ client, progress }) => {
              const total = progress.total_count;
              const p = pct(progress.done_count, total);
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
                      <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-muted text-[11px] font-semibold text-muted-foreground">
                        {clientInitials(client.name)}
                      </span>
                      <span className="min-w-0">
                        <Link
                          to="/clients/$clientId"
                          params={{ clientId: client.id }}
                          className="block truncate font-semibold hover:underline"
                        >
                          {client.name}
                        </Link>
                        <span className="block truncate text-xs text-muted-foreground">
                          {client.store_name ?? "—"}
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
                      <Chip tone={priorityTone[client.priority]}>{client.priority}</Chip>
                    </td>
                  )}
                  {visibleColumnSet.has("product") && (
                    <td className="px-3 py-3 text-muted-foreground">
                      {client.primary_product_name ?? "Unassigned"}
                    </td>
                  )}
                  {visibleColumnSet.has("status") && (
                    <td className="px-3 py-3">
                      <Chip tone={clientStatusTone(clientStatus?.color)}>
                        {clientStatus?.name ?? client.status}
                      </Chip>
                    </td>
                  )}
                  {visibleColumnSet.has("phase") && (
                    <td className="px-3 py-3 tabular-nums text-muted-foreground">
                      {progress.current_phase}/{finalPhase || "—"}
                    </td>
                  )}
                  {visibleColumnSet.has("checklist") && (
                    <td className="px-3 py-2">
                      <div className="flex items-center gap-2.5">
                        <div className="h-1.5 w-24 overflow-hidden rounded-full bg-muted">
                          <div
                            className={`h-full rounded-full ${p === 100 ? "bg-success" : "bg-primary"}`}
                            style={{ width: `${p}%` }}
                          />
                        </div>
                        <span className="text-xs font-semibold tabular-nums">{p}%</span>
                        <span className="text-xs text-muted-foreground">
                          {progress.done_count}/{total}
                        </span>
                      </div>
                    </td>
                  )}
                  {visibleColumnSet.has("updated") && (
                    <td className="px-3 py-3 text-xs text-muted-foreground">
                      {formatDate(progress.last_checklist_update ?? client.updated_at)}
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
