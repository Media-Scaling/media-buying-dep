import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { runWrite } from "@/lib/db";
import { invalidatePortfolioOverview } from "@/features/portfolio/queries";
import { processKeys } from "@/features/process/query-keys";
import { useClientCommitments } from "@/features/process/queries";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  COMMITMENT_STATUS,
  Commitment,
  CommitmentStatus,
  commitmentStatusTone,
  formatDate,
  isCommitmentOverdue,
} from "@/lib/am";

export function ClientCommitments({ clientId }: { clientId: string }) {
  const queryClient = useQueryClient();
  const { data, isLoading } = useClientCommitments(clientId);
  const commitments = data ?? [];
  const [showForm, setShowForm] = useState(false);
  const [description, setDescription] = useState("");
  const [dueDate, setDueDate] = useState("");
  const [saving, setSaving] = useState(false);

  async function addCommitment(e: React.FormEvent) {
    e.preventDefault();
    if (!description.trim()) return;
    setSaving(true);
    const ok = await runWrite(
      supabase.from("client_commitments").insert({
        client_id: clientId,
        description: description.trim(),
        due_date: dueDate || null,
      }),
      { error: "Couldn't add the commitment" },
    );
    setSaving(false);
    if (!ok) return;
    await queryClient.invalidateQueries({ queryKey: processKeys.commitments(clientId) });
    await queryClient.invalidateQueries({ queryKey: processKeys.commitments() });
    await invalidatePortfolioOverview(queryClient);
    setDescription("");
    setDueDate("");
    setShowForm(false);
  }

  async function updateStatus(id: string, status: CommitmentStatus) {
    const resolved = status === "Live" || status === "Closed";
    const ok = await runWrite(
      supabase
        .from("client_commitments")
        .update({ status, resolved_at: resolved ? new Date().toISOString() : null })
        .eq("id", id),
      { error: "Couldn't update the commitment status" },
    );
    if (!ok) return;
    await queryClient.invalidateQueries({ queryKey: processKeys.commitments(clientId) });
    await queryClient.invalidateQueries({ queryKey: processKeys.commitments() });
    await invalidatePortfolioOverview(queryClient);
  }

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">
          Commitments (churn handoff)
        </h2>
        <Button type="button" size="sm" variant="outline" onClick={() => setShowForm((s) => !s)}>
          {showForm ? "Cancel" : "Add commitment"}
        </Button>
      </div>

      {showForm && (
        <form
          onSubmit={addCommitment}
          className="flex flex-wrap items-end gap-3 rounded-lg border border-border bg-card p-4"
        >
          <div className="min-w-[220px] flex-1 space-y-1.5">
            <Label htmlFor="new-commitment-desc">What needs to happen</Label>
            <Input
              id="new-commitment-desc"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="e.g. Save call scheduled, confirm new offer by Friday"
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="new-commitment-due">Due date</Label>
            <Input
              id="new-commitment-due"
              type="date"
              value={dueDate}
              onChange={(e) => setDueDate(e.target.value)}
            />
          </div>
          <Button type="submit" size="sm" disabled={saving}>
            {saving ? "Saving..." : "Add"}
          </Button>
        </form>
      )}

      <div className="rounded-lg border border-border bg-card">
        {isLoading && <p className="px-4 py-3 text-sm text-muted-foreground">Loading...</p>}
        {!isLoading && commitments.length === 0 && (
          <p className="px-4 py-3 text-sm text-muted-foreground">
            No commitments logged for this client.
          </p>
        )}
        {commitments.length > 0 && (
          <div className="divide-y divide-border">
            {commitments.map((c: Commitment) => {
              const overdue = isCommitmentOverdue(c.due_date, c.status);
              return (
                <div
                  key={c.id}
                  className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 text-sm"
                >
                  <span className="min-w-[220px] flex-1">{c.description}</span>
                  <span
                    className={`text-xs ${overdue ? "font-medium text-destructive" : "text-muted-foreground"}`}
                  >
                    {c.due_date ? formatDate(c.due_date) : "no due date"}
                    {overdue && " · overdue"}
                  </span>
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
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
