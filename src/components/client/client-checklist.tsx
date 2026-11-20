import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { runWrite } from "@/lib/db";
import { portfolioKeys } from "@/features/portfolio/query-keys";
import { invalidatePortfolioOverview } from "@/features/portfolio/queries";
import { processKeys } from "@/features/process/query-keys";
import { useClientChecklist } from "@/features/process/queries";
import { Button } from "@/components/ui/button";
import { QueryFeedback } from "@/components/app/query-feedback";
import { Checkbox } from "@/components/ui/checkbox";
import { Textarea } from "@/components/ui/textarea";
import { ChecklistItem, TemplateItem, pct } from "@/lib/am";

export function ClientChecklist({ clientId }: { clientId: string }) {
  const queryClient = useQueryClient();
  const { data, isPending, isError, refetch, isFetching } = useClientChecklist(clientId);
  const [selected, setSelected] = useState<Set<string>>(new Set());

  const template = data?.template ?? [];
  const items = data?.items ?? [];
  const byTemplate = new Map(items.map((i) => [i.template_item_id, i]));

  function toggleSelect(id: string) {
    setSelected((s) => {
      const next = new Set(s);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  async function refreshChecklist() {
    await queryClient.invalidateQueries({ queryKey: processKeys.checklist(clientId) });
    await queryClient.invalidateQueries({ queryKey: portfolioKeys.client(clientId) });
    await queryClient.invalidateQueries({ queryKey: portfolioKeys.assignmentHistory(clientId) });
    await queryClient.invalidateQueries({ queryKey: portfolioKeys.clients() });
    await invalidatePortfolioOverview(queryClient);
  }

  async function bulkRemoveForClient() {
    const ids = Array.from(selected);
    if (!ids.length) return;
    const confirmed = window.confirm(
      `Remove ${ids.length} task${ids.length === 1 ? "" : "s"} for this client only?\n\n` +
        "They stop counting toward progress and the next action. You can restore them at any time.",
    );
    if (!confirmed) return;
    const ok = await setTasksExcluded(ids, true);
    if (!ok) return;
    await refreshChecklist();
    setSelected(new Set());
  }

  async function bulkSetStatus(status: "Feito" | "Pendente") {
    const ids = Array.from(selected);
    if (!ids.length) return;
    const ok = await runWrite(
      supabase
        .from("client_checklist_items")
        .update({ status, completed_at: status === "Feito" ? new Date().toISOString() : null })
        .in("id", ids),
      { error: "Couldn't update the selected items" },
    );
    if (!ok) return;
    await queryClient.invalidateQueries({ queryKey: processKeys.checklist(clientId) });
    await queryClient.invalidateQueries({ queryKey: portfolioKeys.client(clientId) });
    await queryClient.invalidateQueries({ queryKey: portfolioKeys.assignmentHistory(clientId) });
    await queryClient.invalidateQueries({ queryKey: portfolioKeys.clients() });
    await invalidatePortfolioOverview(queryClient);
    setSelected(new Set());
  }

  if (isPending || isError)
    return (
      <QueryFeedback
        error={isError}
        loadingLabel="Loading checklist..."
        errorLabel="Couldn't load the checklist. Try again to view or update tasks."
        onRetry={() => void refetch()}
        retrying={isFetching}
      />
    );

  return (
    <div className="space-y-2">
      {selected.size > 0 && (
        <div className="flex flex-wrap items-center gap-2 rounded-md border border-border bg-card px-3 py-1.5 text-sm">
          <span className="text-muted-foreground">{selected.size} selected</span>
          <Button type="button" size="sm" variant="outline" onClick={() => bulkSetStatus("Feito")}>
            Mark as done
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => bulkSetStatus("Pendente")}
          >
            Mark as pending
          </Button>
          <Button type="button" size="sm" variant="outline" onClick={bulkRemoveForClient}>
            Remove for this client
          </Button>
          <Button type="button" size="sm" variant="ghost" onClick={() => setSelected(new Set())}>
            Clear
          </Button>
        </div>
      )}
      <PhaseList
        clientId={clientId}
        template={template}
        byTemplate={byTemplate}
        selected={selected}
        onToggleSelect={toggleSelect}
      />
    </div>
  );
}

function PhaseList({
  clientId,
  template,
  byTemplate,
  selected,
  onToggleSelect,
}: {
  clientId: string;
  template: TemplateItem[];
  byTemplate: Map<string, ChecklistItem>;
  selected: Set<string>;
  onToggleSelect: (id: string) => void;
}) {
  const [open, setOpen] = useState<Record<number, boolean>>({});

  const phases = useMemo(() => {
    const map = new Map<number, { name: string; items: TemplateItem[] }>();
    for (const t of template) {
      if (!map.has(t.phase_number)) map.set(t.phase_number, { name: t.phase_name, items: [] });
      map.get(t.phase_number)!.items.push(t);
    }
    return [...map.entries()].sort((a, b) => a[0] - b[0]);
  }, [template]);

  return (
    <div className="space-y-2">
      {phases.map(([number, phase]) => {
        const counted = phase.items.filter((t) => !byTemplate.get(t.id)?.excluded_at);
        const doneCount = counted.filter((t) => byTemplate.get(t.id)?.status === "Feito").length;
        const removedCount = phase.items.length - counted.length;
        const isOpen = open[number] ?? doneCount < counted.length;
        return (
          <div key={number} className="overflow-hidden rounded-lg border border-border bg-card">
            <button
              type="button"
              onClick={() => setOpen((o) => ({ ...o, [number]: !isOpen }))}
              className="flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-muted/40"
            >
              <span className="text-xs tabular-nums text-muted-foreground">
                {isOpen ? "▾" : "▸"}
              </span>
              <span className="text-sm font-medium">
                Phase {number} — {phase.name}
              </span>
              <span className="ml-auto flex items-center gap-2">
                <span className="tabular-nums text-xs text-muted-foreground">
                  {doneCount}/{counted.length} · {pct(doneCount, counted.length)}%
                  {removedCount > 0 && ` · ${removedCount} removed`}
                </span>
                <span className="h-1.5 w-20 overflow-hidden rounded bg-muted">
                  <span
                    className="block h-full rounded bg-primary"
                    style={{ width: `${pct(doneCount, counted.length)}%` }}
                  />
                </span>
              </span>
            </button>
            {isOpen && (
              <div className="divide-y divide-border border-t border-border">
                {phase.items.map((t) => (
                  <ChecklistRow
                    key={t.id}
                    clientId={clientId}
                    template={t}
                    item={byTemplate.get(t.id)}
                    selected={Boolean(
                      byTemplate.get(t.id) && selected.has(byTemplate.get(t.id)!.id),
                    )}
                    onToggleSelect={onToggleSelect}
                  />
                ))}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

function ChecklistRow({
  clientId,
  template,
  item,
  selected,
  onToggleSelect,
}: {
  clientId: string;
  template: TemplateItem;
  item: ChecklistItem | undefined;
  selected: boolean;
  onToggleSelect: (id: string) => void;
}) {
  const queryClient = useQueryClient();
  const [notes, setNotes] = useState(item?.notes ?? "");
  const [showNotes, setShowNotes] = useState(Boolean(item?.notes));
  const checked = item?.status === "Feito";
  const removed = Boolean(item?.excluded_at);
  const [busy, setBusy] = useState(false);

  async function setRemoved(value: boolean) {
    if (!item) return;
    if (
      value &&
      !window.confirm(
        `Remove "${template.item_text}" for this client only?\n\n` +
          "It stops counting toward progress and the next action. You can restore it at any time.",
      )
    )
      return;
    setBusy(true);
    const ok = await setTasksExcluded([item.id], value);
    if (ok) {
      await queryClient.invalidateQueries({ queryKey: processKeys.checklist(clientId) });
      await queryClient.invalidateQueries({ queryKey: portfolioKeys.client(clientId) });
      await queryClient.invalidateQueries({ queryKey: portfolioKeys.assignmentHistory(clientId) });
      await queryClient.invalidateQueries({ queryKey: portfolioKeys.clients() });
      await invalidatePortfolioOverview(queryClient);
    }
    setBusy(false);
  }

  useEffect(() => {
    setNotes(item?.notes ?? "");
  }, [item?.notes]);

  async function toggle(value: boolean) {
    if (!item) return;
    const ok = await runWrite(
      supabase
        .from("client_checklist_items")
        .update({
          status: value ? "Feito" : "Pendente",
          completed_at: value ? new Date().toISOString() : null,
        })
        .eq("id", item.id),
      { error: "Couldn't update this checklist item" },
    );
    if (!ok) return;
    await queryClient.invalidateQueries({ queryKey: processKeys.checklist(clientId) });
    await queryClient.invalidateQueries({ queryKey: portfolioKeys.client(clientId) });
    await queryClient.invalidateQueries({ queryKey: portfolioKeys.assignmentHistory(clientId) });
    await queryClient.invalidateQueries({ queryKey: portfolioKeys.clients() });
    await invalidatePortfolioOverview(queryClient);
  }

  async function saveNotes() {
    if (!item) return;
    const ok = await runWrite(
      supabase
        .from("client_checklist_items")
        .update({ notes: notes || null })
        .eq("id", item.id),
      { error: "Couldn't save this note", success: "Note saved" },
    );
    if (!ok) return;
    await queryClient.invalidateQueries({ queryKey: processKeys.checklist(clientId) });
  }

  if (removed) {
    return (
      <div className="flex items-start gap-3 bg-muted/20 px-4 py-2.5">
        <span className="w-[52px] shrink-0" />
        <span className="w-6 shrink-0 text-xs tabular-nums text-muted-foreground">
          {template.item_order}.
        </span>
        <span className="flex-1 text-sm text-muted-foreground line-through">
          {template.item_text}
        </span>
        <span className="shrink-0 text-xs text-muted-foreground">Removed for this client</span>
        <button
          type="button"
          disabled={busy}
          onClick={() => void setRemoved(false)}
          className="shrink-0 text-xs font-medium text-primary hover:underline disabled:opacity-50"
        >
          Restore
        </button>
      </div>
    );
  }

  return (
    <div className="px-4 py-2.5">
      <div className="flex items-start gap-3">
        <Checkbox
          checked={selected}
          onCheckedChange={() => item && onToggleSelect(item.id)}
          disabled={!item}
          title="Select for bulk action"
          className="mt-0.5 opacity-50"
        />
        <Checkbox
          checked={checked}
          onCheckedChange={(v) => toggle(Boolean(v))}
          className="mt-0.5"
        />
        <span className="w-6 shrink-0 text-xs tabular-nums text-muted-foreground">
          {template.item_order}.
        </span>
        <span className={`flex-1 text-sm ${checked ? "text-muted-foreground line-through" : ""}`}>
          {template.item_text}
        </span>
        <button
          type="button"
          onClick={() => setShowNotes((s) => !s)}
          className="shrink-0 text-xs text-muted-foreground hover:underline"
        >
          {notes ? "Note" : "+ note"}
        </button>
        {item && (
          <button
            type="button"
            disabled={busy}
            onClick={() => void setRemoved(true)}
            title="Remove this task for this client only"
            className="shrink-0 text-xs text-muted-foreground hover:text-destructive hover:underline disabled:opacity-50"
          >
            Remove
          </button>
        )}
      </div>
      {showNotes && (
        <div className="mt-2 flex items-start gap-2 pl-12">
          <Textarea
            rows={2}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            className="text-sm"
          />
          <Button type="button" size="sm" variant="outline" onClick={saveNotes}>
            Save
          </Button>
        </div>
      )}
    </div>
  );
}

/** Removes (or restores) tasks for this client only; the shared checklist is unchanged. */
async function setTasksExcluded(ids: string[], excluded: boolean) {
  return runWrite(
    supabase
      .from("client_checklist_items")
      .update({ excluded_at: excluded ? new Date().toISOString() : null })
      .in("id", ids),
    {
      error: excluded ? "Couldn't remove the task for this client" : "Couldn't restore the task",
      success: excluded
        ? `Task${ids.length === 1 ? "" : "s"} removed for this client`
        : "Task restored",
    },
  );
}
