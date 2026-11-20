import { createFileRoute, Link } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { runWrite } from "@/lib/db";
import { invalidatePortfolioOverview, useClientsData } from "@/features/portfolio/queries";
import { processKeys } from "@/features/process/query-keys";
import { useCommitmentsData } from "@/features/process/queries";
import { requireCapabilityAccess } from "@/features/management/authorization";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { SortableTh } from "@/components/app/sortable-th";
import { SummaryCard } from "@/components/app/summary-card";
import {
  COMMITMENT_STATUS,
  CommitmentStatus,
  commitmentStatusTone,
  formatDate,
  isCommitmentOpen,
  isCommitmentOverdue,
  isInactiveStatus,
} from "@/lib/am";

export const Route = createFileRoute("/_authenticated/commitments")({
  head: () => ({
    meta: [
      { title: "Commitments | Media Buying Hub" },
      {
        name: "description",
        content:
          "Churn handoff tracking across all clients: open commitments, due dates and status.",
      },
      { property: "og:title", content: "Commitments | Media Buying Hub" },
      { property: "og:description", content: "Churn handoff tracking across all clients." },
    ],
  }),
  beforeLoad: requireCapabilityAccess("commitments.view"),
  component: CommitmentsPage,
});

type SortKey = "client" | "status" | "due" | "updated";
const STATUS_ORDER: Record<CommitmentStatus, number> = {
  "New Handoff": 0,
  "In Progress": 1,
  Live: 2,
  Closed: 3,
};

function CommitmentsPage() {
  const { data, isLoading, error } = useCommitmentsData();
  const { data: clientsData } = useClientsData();
  const queryClient = useQueryClient();

  const [status, setStatus] = useState("");
  const [overdueOnly, setOverdueOnly] = useState(false);
  const [search, setSearch] = useState("");
  const [sortKey, setSortKey] = useState<SortKey>("due");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("asc");
  const [showForm, setShowForm] = useState(false);

  function toggleSort(key: SortKey) {
    if (sortKey === key) setSortDir((d) => (d === "asc" ? "desc" : "asc"));
    else {
      setSortKey(key);
      setSortDir("asc");
    }
  }

  const rows = useMemo(() => {
    const filtered = (data ?? []).filter((c) => {
      if (status && c.status !== status) return false;
      if (overdueOnly && !isCommitmentOverdue(c.due_date, c.status)) return false;
      if (
        search &&
        !`${c.client_name} ${c.description}`.toLowerCase().includes(search.toLowerCase())
      )
        return false;
      return true;
    });
    const dir = sortDir === "asc" ? 1 : -1;
    return [...filtered].sort((a, b) => {
      switch (sortKey) {
        case "client":
          return dir * a.client_name.localeCompare(b.client_name);
        case "status":
          return dir * (STATUS_ORDER[a.status] - STATUS_ORDER[b.status]);
        case "due": {
          if (!a.due_date && !b.due_date) return 0;
          if (!a.due_date) return dir;
          if (!b.due_date) return -dir;
          return dir * (new Date(a.due_date).getTime() - new Date(b.due_date).getTime());
        }
        case "updated":
          return dir * (new Date(a.updated_at).getTime() - new Date(b.updated_at).getTime());
        default:
          return 0;
      }
    });
  }, [data, status, overdueOnly, search, sortKey, sortDir]);

  // The list shows every commitment; the indicators skip inactive accounts.
  const inactiveClientIds = useMemo(
    () =>
      new Set(
        (clientsData ?? [])
          .filter(({ client }) => isInactiveStatus(client.status))
          .map(({ client }) => client.id),
      ),
    [clientsData],
  );

  const summary = useMemo(() => {
    const all = (data ?? []).filter((c) => !inactiveClientIds.has(c.client_id));
    const open = all.filter((c) => isCommitmentOpen(c.status));
    const overdue = open.filter((c) => isCommitmentOverdue(c.due_date, c.status));
    return {
      total: all.length,
      open: open.length,
      overdue: overdue.length,
      closed: all.length - open.length,
    };
  }, [data, inactiveClientIds]);

  async function updateStatus(id: string, next: CommitmentStatus) {
    const resolved = next === "Live" || next === "Closed";
    const ok = await runWrite(
      supabase
        .from("client_commitments")
        .update({ status: next, resolved_at: resolved ? new Date().toISOString() : null })
        .eq("id", id),
      { error: "Couldn't update the commitment status" },
    );
    if (!ok) return;
    await queryClient.invalidateQueries({ queryKey: processKeys.commitments() });
    await invalidatePortfolioOverview(queryClient);
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight">Commitments</h1>
          <p className="text-sm text-muted-foreground">
            Churn handoff tracking across all clients.
          </p>
        </div>
        <Button size="sm" onClick={() => setShowForm((s) => !s)}>
          {showForm ? "Cancel" : "Add commitment"}
        </Button>
      </div>

      {showForm && (
        <NewCommitmentForm
          clients={(clientsData ?? []).map((r) => r.client)}
          onDone={() => setShowForm(false)}
        />
      )}

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <SummaryCard label="Total" value={String(summary.total)} />
        <SummaryCard label="Open" value={String(summary.open)} hint="New Handoff + In Progress" />
        <SummaryCard label="Overdue" value={String(summary.overdue)} />
        <SummaryCard label="Closed" value={String(summary.closed)} hint="Live + Closed" />
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <Input
          placeholder="Search by client or description"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className="h-9 w-64"
        />
        <select
          value={status}
          onChange={(e) => setStatus(e.target.value)}
          className="h-9 rounded-md border border-input bg-background px-2 text-sm"
        >
          <option value="">Status: all</option>
          {COMMITMENT_STATUS.map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </select>
        <label className="flex items-center gap-1.5 text-sm text-muted-foreground">
          <input
            type="checkbox"
            checked={overdueOnly}
            onChange={(e) => setOverdueOnly(e.target.checked)}
          />
          Overdue only
        </label>
        {(status || overdueOnly || search) && (
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              setStatus("");
              setOverdueOnly(false);
              setSearch("");
            }}
          >
            Clear
          </Button>
        )}
      </div>

      <div className="overflow-x-auto rounded-lg border border-border bg-card">
        <table className="w-full text-sm">
          <thead className="border-b border-border bg-muted/50 text-left text-xs uppercase tracking-wide text-muted-foreground">
            <tr>
              <SortableTh
                label="Client"
                sortKey="client"
                currentKey={sortKey}
                dir={sortDir}
                onSort={toggleSort}
              />
              <th className="px-3 py-2 font-medium">Description</th>
              <SortableTh
                label="Status"
                sortKey="status"
                currentKey={sortKey}
                dir={sortDir}
                onSort={toggleSort}
              />
              <SortableTh
                label="Due"
                sortKey="due"
                currentKey={sortKey}
                dir={sortDir}
                onSort={toggleSort}
              />
              <SortableTh
                label="Updated"
                sortKey="updated"
                currentKey={sortKey}
                dir={sortDir}
                onSort={toggleSort}
              />
            </tr>
          </thead>
          <tbody>
            {isLoading && (
              <tr>
                <td colSpan={5} className="px-3 py-6 text-center text-muted-foreground">
                  Loading...
                </td>
              </tr>
            )}
            {error && (
              <tr>
                <td colSpan={5} className="px-3 py-6 text-center text-destructive">
                  Couldn't load commitments.
                </td>
              </tr>
            )}
            {!isLoading && !rows.length && (
              <tr>
                <td colSpan={5} className="px-3 py-6 text-center text-muted-foreground">
                  No commitments found.
                </td>
              </tr>
            )}
            {rows.map((c) => {
              const overdue = isCommitmentOverdue(c.due_date, c.status);
              return (
                <tr key={c.id} className="border-b border-border last:border-0 hover:bg-muted/40">
                  <td className="px-3 py-2">
                    <Link
                      to="/clients/$clientId"
                      params={{ clientId: c.client_id }}
                      className="font-medium hover:underline"
                    >
                      {c.client_name}
                    </Link>
                  </td>
                  <td className="max-w-[360px] px-3 py-2 text-muted-foreground">{c.description}</td>
                  <td className="px-3 py-2">
                    <select
                      value={c.status}
                      onChange={(e) => updateStatus(c.id, e.target.value as CommitmentStatus)}
                      className={`h-8 rounded-md border px-2 text-xs font-medium ${commitmentStatusTone[c.status]}`}
                    >
                      {COMMITMENT_STATUS.map((s) => (
                        <option key={s} value={s}>
                          {s}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td
                    className={`px-3 py-2 text-xs ${overdue ? "font-medium text-destructive" : "text-muted-foreground"}`}
                  >
                    {c.due_date ? formatDate(c.due_date) : "—"}
                    {overdue && " · overdue"}
                  </td>
                  <td className="px-3 py-2 text-xs text-muted-foreground">
                    {formatDate(c.updated_at)}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function NewCommitmentForm({
  clients,
  onDone,
}: {
  clients: Array<{ id: string; name: string }>;
  onDone: () => void;
}) {
  const queryClient = useQueryClient();
  const [clientId, setClientId] = useState(clients[0]?.id ?? "");
  const [description, setDescription] = useState("");
  const [dueDate, setDueDate] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!clientId || !description.trim()) {
      setError("Pick a client and describe the commitment.");
      return;
    }
    setSaving(true);
    setError(null);
    const { error: err } = await supabase.from("client_commitments").insert({
      client_id: clientId,
      description: description.trim(),
      due_date: dueDate || null,
    });
    setSaving(false);
    if (err) {
      setError(err.message);
      return;
    }
    await queryClient.invalidateQueries({ queryKey: processKeys.commitments() });
    await queryClient.invalidateQueries({ queryKey: processKeys.commitments(clientId) });
    await invalidatePortfolioOverview(queryClient);
    setDescription("");
    setDueDate("");
    onDone();
  }

  return (
    <form onSubmit={onSubmit} className="space-y-3 rounded-lg border border-border bg-card p-4">
      <div className="grid gap-3 md:grid-cols-[220px_1fr_160px]">
        <div className="space-y-1.5">
          <Label>Client</Label>
          <select
            value={clientId}
            onChange={(e) => setClientId(e.target.value)}
            className="h-9 w-full rounded-md border border-input bg-background px-2 text-sm"
          >
            {clients.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="commitment-description">What needs to happen</Label>
          <Input
            id="commitment-description"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="e.g. Save call scheduled, confirm new offer by Friday"
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="commitment-due">Due date</Label>
          <Input
            id="commitment-due"
            type="date"
            value={dueDate}
            onChange={(e) => setDueDate(e.target.value)}
          />
        </div>
      </div>
      {error && <p className="text-sm text-destructive">{error}</p>}
      <Button type="submit" size="sm" disabled={saving}>
        {saving ? "Saving..." : "Add commitment"}
      </Button>
    </form>
  );
}
