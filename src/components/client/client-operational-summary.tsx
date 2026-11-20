import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { Pencil } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { runWrite } from "@/lib/db";
import { portfolioKeys } from "@/features/portfolio/query-keys";
import { invalidatePortfolioOverview } from "@/features/portfolio/queries";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Chip } from "@/components/app/chip";
import { Client, WAITING_ON, WaitingOn, formatDate } from "@/lib/am";
import { effectiveNextAction, isActionOverdue } from "@/features/operations";
import { operationStageTone } from "@/features/operations/model/account-operation";

export function ClientOperationalSummary({
  client,
  stage,
  currentTask,
  assignedAm,
}: {
  client: Client;
  stage: string;
  currentTask: string | null;
  assignedAm: string;
}) {
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [nextAction, setNextAction] = useState(client.next_action ?? "");
  const [waitingOn, setWaitingOn] = useState<WaitingOn | "">(client.waiting_on ?? "");
  const [dueDate, setDueDate] = useState(client.action_due_date ?? "");
  const [blocker, setBlocker] = useState(client.blocker_notes ?? "");

  useEffect(() => {
    setNextAction(client.next_action ?? "");
    setWaitingOn(client.waiting_on ?? "");
    setDueDate(client.action_due_date ?? "");
    setBlocker(client.blocker_notes ?? "");
  }, [client]);

  async function save() {
    setSaving(true);
    const ok = await runWrite(
      supabase
        .from("clients")
        .update({
          next_action: nextAction.trim() || null,
          waiting_on: waitingOn || null,
          action_due_date: dueDate || null,
          blocker_notes: blocker.trim() || null,
        })
        .eq("id", client.id),
      { error: "Couldn't update the account operation", success: "Account operation updated" },
    );
    if (ok) {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: portfolioKeys.client(client.id) }),
        queryClient.invalidateQueries({ queryKey: portfolioKeys.clients() }),
        invalidatePortfolioOverview(queryClient),
      ]);
      setEditing(false);
    }
    setSaving(false);
  }

  const effectiveAction = effectiveNextAction({
    status: client.status,
    manualAction: client.next_action,
    currentChecklistItem: currentTask,
  });
  const hasManualOverride = Boolean(client.next_action?.trim());
  const overdue = isActionOverdue(client.action_due_date, effectiveAction);

  return (
    <section className="rounded-xl border border-border bg-card p-4 shadow-sm">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">
            Account operation
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            The stage and next action follow the first pending checklist item. Add a manual override
            only when the account needs a different action.
          </p>
        </div>
        {!editing && (
          <Button type="button" size="sm" variant="outline" onClick={() => setEditing(true)}>
            <Pencil /> Update
          </Button>
        )}
      </div>

      {!editing ? (
        <div className="mt-4 grid gap-4 md:grid-cols-2 xl:grid-cols-5">
          <OperationalField label="Current stage">
            <Chip tone={operationStageTone(stage, client.status)}>{stage}</Chip>
            {currentTask && (
              <p className="mt-1 line-clamp-2 text-xs text-muted-foreground">{currentTask}</p>
            )}
          </OperationalField>
          <OperationalField label="Next action">
            <p className={effectiveAction ? "font-medium" : "text-warning"}>
              {effectiveAction || "No next action available"}
            </p>
            {effectiveAction && (
              <p className="mt-1 text-xs text-muted-foreground">
                {hasManualOverride ? "Manual override" : "Automatically from checklist"}
              </p>
            )}
          </OperationalField>
          <OperationalField label="Waiting on">
            <p className="font-medium">{client.waiting_on || "No dependency"}</p>
          </OperationalField>
          <OperationalField label="Owner">
            <p className="font-medium">{assignedAm}</p>
          </OperationalField>
          <OperationalField label="Action due date">
            <p className={overdue ? "font-semibold text-destructive" : "font-medium"}>
              {client.action_due_date ? formatDate(client.action_due_date) : "No due date"}
              {overdue ? " · Overdue" : ""}
            </p>
          </OperationalField>
          {client.blocker_notes && (
            <div className="rounded-lg border border-warning/25 bg-warning-soft px-3 py-2 md:col-span-2 xl:col-span-5">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-warning">
                Blocker
              </p>
              <p className="mt-1 text-sm">{client.blocker_notes}</p>
            </div>
          )}
        </div>
      ) : (
        <div className="mt-4 space-y-4">
          <div className="grid gap-4 md:grid-cols-3">
            <div className="space-y-1.5 md:col-span-2">
              <Label htmlFor="operational-next-action">Manual next action override</Label>
              <Input
                id="operational-next-action"
                value={nextAction}
                onChange={(event) => setNextAction(event.target.value)}
                placeholder="Leave empty to follow the checklist"
              />
              <p className="text-xs text-muted-foreground">
                Automatic action: {currentTask || "No pending checklist task"}
              </p>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="operational-due-date">Action due date</Label>
              <Input
                id="operational-due-date"
                type="date"
                value={dueDate}
                onChange={(event) => setDueDate(event.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="operational-waiting-on">Waiting on</Label>
              <select
                id="operational-waiting-on"
                value={waitingOn}
                onChange={(event) => setWaitingOn(event.target.value as WaitingOn | "")}
                className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm"
              >
                <option value="">No dependency</option>
                {WAITING_ON.map((option) => (
                  <option key={option} value={option}>
                    {option}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1.5 md:col-span-2">
              <Label htmlFor="operational-blocker">Blocker</Label>
              <Textarea
                id="operational-blocker"
                rows={2}
                value={blocker}
                onChange={(event) => setBlocker(event.target.value)}
                placeholder="Describe only what is preventing progress"
              />
            </div>
          </div>
          <div className="flex items-center gap-2">
            <Button type="button" onClick={() => void save()} disabled={saving}>
              {saving ? "Saving..." : "Save operation"}
            </Button>
            <Button
              type="button"
              variant="ghost"
              onClick={() => setEditing(false)}
              disabled={saving}
            >
              Cancel
            </Button>
          </div>
        </div>
      )}
    </section>
  );
}

function OperationalField({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
        {label}
      </p>
      <div className="text-sm">{children}</div>
    </div>
  );
}
