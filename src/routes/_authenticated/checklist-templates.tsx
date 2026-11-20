import { createFileRoute, useBlocker } from "@tanstack/react-router";
import { useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  CheckCircle2,
  ChevronDown,
  Eye,
  Pencil,
  Plus,
  Trash2,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  rebaseDraftFields,
  sameDraftFields,
  type DraftFields,
} from "@/features/process/draft-fields";
import { toast } from "sonner";
import { requireCapabilityAccess } from "@/features/management/authorization";
import {
  type ChecklistTemplateItem,
  type ChecklistTemplatePhase,
  useChecklistTemplateEditor,
} from "@/features/process/checklist-template-queries";
import { buildChecklistDraftReview } from "@/features/process/checklist-draft-review";
import { processKeys } from "@/features/process/query-keys";
import { portfolioKeys } from "@/features/portfolio/query-keys";
import { invalidatePortfolioOverview } from "@/features/portfolio/queries";
import { supabase } from "@/integrations/supabase/client";
import {
  OPERATIONAL_STAGE_OPTIONS,
  operationalStageLabel,
  type OperationalStageKey,
} from "@/lib/am";
import { runWrite } from "@/lib/db";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { Chip } from "@/components/app/chip";
import { QueryFeedback } from "@/components/app/query-feedback";
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

export const Route = createFileRoute("/_authenticated/checklist-templates")({
  head: () => ({
    meta: [
      { title: "Checklist Templates | Media Buying Hub" },
      {
        name: "description",
        content: "Create, review, and publish versioned client checklist drafts.",
      },
    ],
  }),
  beforeLoad: requireCapabilityAccess("process.manage"),
  component: ChecklistTemplatesPage,
});

function ChecklistTemplatesPage() {
  const queryClient = useQueryClient();
  const { data, isLoading, error, refetch, isFetching } = useChecklistTemplateEditor();
  const [action, setAction] = useState<string | null>(null);
  const [savingAll, setSavingAll] = useState(false);
  const [publishReviewOpen, setPublishReviewOpen] = useState(false);
  const [newPhaseName, setNewPhaseName] = useState("");
  const [pendingSaves, setPendingSaves] = useState<Record<string, PendingSave>>({});
  const registerPendingSave = useCallback((id: string, pending: PendingSave | null) => {
    setPendingSaves((current) => {
      if (pending) return current[id] === pending ? current : { ...current, [id]: pending };
      if (!(id in current)) return current;
      const next = { ...current };
      delete next[id];
      return next;
    });
  }, []);
  const hasUnsavedChanges = Boolean(newPhaseName.trim()) || Object.keys(pendingSaves).length > 0;
  const navigationBlocker = useBlocker({
    shouldBlockFn: () => hasUnsavedChanges,
    enableBeforeUnload: hasUnsavedChanges,
    withResolver: true,
  });

  const publishedPhases = useMemo(
    () => data?.phases.filter((phase) => phase.template_version_id === data.published?.id) ?? [],
    [data],
  );
  const publishedItems = useMemo(
    () => data?.items.filter((item) => item.template_version_id === data.published?.id) ?? [],
    [data],
  );
  const draftPhases = useMemo(
    () =>
      (data?.phases.filter((phase) => phase.template_version_id === data.draft?.id) ?? []).sort(
        (a, b) => a.phase_order - b.phase_order,
      ),
    [data],
  );
  const draftItems = useMemo(
    () =>
      (data?.items.filter((item) => item.template_version_id === data.draft?.id) ?? []).sort(
        (a, b) => a.item_order - b.item_order,
      ),
    [data],
  );

  async function refresh() {
    await queryClient.invalidateQueries({ queryKey: processKeys.checklistTemplates() });
  }

  async function createDraft() {
    if (!data?.template) return;
    setAction("create-draft");
    const { error: createError } = await supabase.rpc("create_checklist_draft", {
      target_template_id: data.template.id,
    });
    if (createError) {
      toast.error("Couldn't create the checklist draft", { description: createError.message });
    } else {
      toast.success("Editing mode started", {
        description: "Your changes stay private until you publish them.",
      });
      await refresh();
    }
    setAction(null);
  }

  // Deleting from the active checklist goes through a draft, so the change is
  // reviewed and published like any other (client history is kept on publish).
  async function deleteFromActiveChecklist(target: {
    kind: "phase" | "item";
    key: string;
    label: string;
  }) {
    if (!data?.template || data.draft) return;
    const confirmed = window.confirm(
      `Delete ${target.kind} "${target.label}"?\n\n` +
        "A draft of the next checklist version is created without it. Review and publish the " +
        "draft to remove it from every client — completed history is kept.",
    );
    if (!confirmed) return;

    setAction(`delete-active-${target.key}`);
    const { data: draftId, error: draftError } = await supabase.rpc("create_checklist_draft", {
      target_template_id: data.template.id,
    });
    if (draftError || !draftId) {
      toast.error("Couldn't open a draft for this change", { description: draftError?.message });
      setAction(null);
      return;
    }

    const ok =
      target.kind === "phase"
        ? await runWrite(
            supabase
              .from("checklist_template_phases")
              .delete()
              .eq("template_version_id", draftId)
              .eq("phase_key", target.key),
            { error: "Couldn't delete this phase from the draft" },
          )
        : await runWrite(
            supabase
              .from("checklist_template_items")
              .delete()
              .eq("template_version_id", draftId)
              .eq("item_key", target.key),
            { error: "Couldn't delete this item from the draft" },
          );
    await refresh();
    setAction(null);
    if (ok) {
      toast.success(`${target.kind === "phase" ? "Phase" : "Item"} deleted in the draft`, {
        description: "Use Review & publish to apply the change to every client.",
      });
    }
  }

  async function discardDraft() {
    if (!data?.draft) return;
    const confirmed = window.confirm(
      "Discard this draft? All unpublished checklist changes will be permanently removed.",
    );
    if (!confirmed) return;

    setAction("discard-draft");
    const ok = await runWrite(
      supabase.from("checklist_template_versions").delete().eq("id", data.draft.id),
      { error: "Couldn't discard the checklist draft", success: "Draft discarded" },
    );
    if (ok) {
      setNewPhaseName("");
      setPendingSaves({});
      await refresh();
    }
    setAction(null);
  }

  function reviewPublication() {
    if (!data?.draft || !data.published) return;
    if (error) {
      toast.error("Reload the checklist before publishing");
      return;
    }
    if (hasUnsavedChanges) {
      toast.error("Save your changes before publishing");
      return;
    }
    setPublishReviewOpen(true);
  }

  async function publishDraft() {
    if (!data?.draft || !data.published) return;

    setAction("publish-draft");
    const { data: result, error: publishError } = await supabase.rpc("publish_checklist_draft", {
      target_version_id: data.draft.id,
    });
    if (publishError) {
      toast.error("Couldn't publish the checklist draft", {
        description: publishError.message,
      });
      setAction(null);
      return;
    }

    const publication = result as {
      version_number?: number;
      clients_updated?: number;
      clients_verified?: number;
    } | null;
    toast.success(
      `Checklist v${publication?.version_number ?? data.draft.version_number} published`,
      {
        description: `${publication?.clients_verified ?? publication?.clients_updated ?? 0} clients updated and verified while preserving existing progress.`,
      },
    );
    setPublishReviewOpen(false);
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: processKeys.all }),
      queryClient.invalidateQueries({ queryKey: portfolioKeys.clients() }),
      invalidatePortfolioOverview(queryClient),
    ]);
    setAction(null);
  }

  async function addPhase() {
    if (!data?.draft) return false;
    const phaseName = newPhaseName.trim();
    if (!phaseName) {
      toast.error("Phase name is required");
      return false;
    }

    setAction("add-phase");
    const phaseOrder = Math.max(0, ...draftPhases.map((phase) => phase.phase_order)) + 1;
    const ok = await runWrite(
      supabase.from("checklist_template_phases").insert({
        template_version_id: data.draft.id,
        phase_key: `phase-${crypto.randomUUID()}`,
        phase_order: phaseOrder,
        phase_name: phaseName,
      }),
      { error: "Couldn't add this phase", success: "Phase added" },
    );
    if (ok) {
      setNewPhaseName("");
      await refresh();
    }
    setAction(null);
    return ok;
  }

  async function saveAllChanges() {
    if (!hasUnsavedChanges || savingAll || action) return;
    const saves = Object.values(pendingSaves);

    setSavingAll(true);
    try {
      let saved = true;
      if (newPhaseName.trim()) saved = await addPhase();
      for (const pending of saves) {
        if (!saved) break;
        if (!(await pending.save())) {
          saved = false;
          break;
        }
      }
      if (saved) toast.success("All checklist changes saved");
    } finally {
      setSavingAll(false);
    }
  }

  async function movePhase(phaseId: string, direction: -1 | 1) {
    setAction(`move-phase-${phaseId}`);
    const { error: moveError } = await supabase.rpc("move_checklist_draft_phase", {
      target_phase_id: phaseId,
      move_direction: direction,
    });
    if (moveError) {
      toast.error("Couldn't reorder this phase", { description: moveError.message });
    } else {
      await refresh();
    }
    setAction(null);
  }

  async function moveItem(itemId: string, direction: -1 | 1) {
    setAction(`move-item-${itemId}`);
    const { error: moveError } = await supabase.rpc("move_checklist_draft_item", {
      target_item_id: itemId,
      move_direction: direction,
    });
    if (moveError) {
      toast.error("Couldn't reorder this item", { description: moveError.message });
    } else {
      await refresh();
    }
    setAction(null);
  }

  function revealPhase(phaseId: string) {
    const phaseElement = document.getElementById(`checklist-phase-${phaseId}`);
    if (phaseElement instanceof HTMLDetailsElement) phaseElement.open = true;
    phaseElement?.scrollIntoView({ behavior: "smooth", block: "center" });
  }

  if (isLoading) return <p className="text-sm text-muted-foreground">Loading checklist...</p>;

  if (error && !data) {
    return (
      <QueryFeedback
        error
        loadingLabel="Loading checklist..."
        errorLabel="Couldn't load the checklist template. Try again to open the editor."
        onRetry={() => void refetch()}
        retrying={isFetching}
      />
    );
  }

  if (!data?.template || !data.published) {
    return (
      <div className="rounded-lg border border-warning/40 bg-warning/10 p-4 text-sm">
        No published checklist template is available. Apply the V15.1 database migration first.
      </div>
    );
  }

  const activeDraftPhases = draftPhases.filter((phase) => phase.is_active);
  const activeDraftItems = draftItems.filter(
    (item) => item.is_active && activeDraftPhases.some((phase) => phase.id === item.phase_id),
  );
  const activePublishedPhases = publishedPhases.filter((phase) => phase.is_active);
  const activePublishedPhaseIds = new Set(activePublishedPhases.map((phase) => phase.id));
  const activePublishedItems = publishedItems.filter(
    (item) => item.is_active && activePublishedPhaseIds.has(item.phase_id),
  );
  const hasEmptyActivePhase = activeDraftPhases.some(
    (phase) => !activeDraftItems.some((item) => item.phase_id === phase.id),
  );
  const hasUnassignedOperationalStage = activeDraftItems.some(
    (item) => item.operational_stage_key === "needs_review",
  );
  const emptyActivePhases = activeDraftPhases.filter(
    (phase) => !activeDraftItems.some((item) => item.phase_id === phase.id),
  );
  const unassignedStageItems = activeDraftItems.filter(
    (item) => item.operational_stage_key === "needs_review",
  );
  const firstUnassignedPhaseId = unassignedStageItems[0]?.phase_id;
  const draftReview = buildChecklistDraftReview(
    publishedPhases,
    publishedItems,
    draftPhases,
    draftItems,
  );
  const pendingChangeCount =
    Object.keys(pendingSaves).length + Number(Boolean(newPhaseName.trim()));
  const hasDraftDifferences =
    draftReview.phasesAdded +
      draftReview.phasesRemoved +
      draftReview.phasesChanged +
      draftReview.itemsAdded +
      draftReview.itemsRemoved +
      draftReview.itemsChanged >
    0;
  const canReviewPublication =
    !action &&
    !savingAll &&
    !error &&
    !hasUnsavedChanges &&
    activeDraftPhases.length > 0 &&
    activeDraftItems.length > 0 &&
    !hasEmptyActivePhase &&
    !hasUnassignedOperationalStage &&
    hasDraftDifferences;

  return (
    <>
      <div className="space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h1 className="text-xl font-semibold tracking-tight">Client checklist</h1>
            <p className="text-sm text-muted-foreground">
              Review the live process, make changes, and publish them to every client.
            </p>
          </div>
          {!data.draft && (
            <Button
              type="button"
              size="sm"
              disabled={Boolean(action) || savingAll}
              onClick={createDraft}
            >
              <Pencil className="size-4" />
              {action === "create-draft" ? "Opening editor..." : "Edit active checklist"}
            </Button>
          )}
        </div>

        {error && (
          <QueryFeedback
            error
            loadingLabel="Loading checklist..."
            errorLabel="Couldn't refresh the checklist. Your unsaved edits are still here. Try again before publishing."
            onRetry={() => void refetch()}
            retrying={isFetching}
          />
        )}

        {data.draft && (
          <div className="sticky top-16 z-10 -mx-2 rounded-xl border border-border bg-card/95 p-3 shadow-sm backdrop-blur supports-[backdrop-filter]:bg-card/90">
            <div className="flex flex-wrap items-center gap-3">
              <div className="flex min-w-[220px] flex-1 items-center gap-2">
                {hasUnsavedChanges ? (
                  <AlertTriangle className="size-4 shrink-0 text-warning" />
                ) : (
                  <CheckCircle2 className="size-4 shrink-0 text-success" />
                )}
                <div>
                  <p className="text-sm font-semibold">Draft v{data.draft.version_number}</p>
                  <p className="text-xs text-muted-foreground">
                    {hasUnsavedChanges
                      ? `${pendingChangeCount} unsaved change${pendingChangeCount === 1 ? "" : "s"}`
                      : "All draft changes are saved"}
                  </p>
                </div>
              </div>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                disabled={Boolean(action) || savingAll}
                onClick={discardDraft}
              >
                {action === "discard-draft" ? "Discarding..." : "Discard draft"}
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={!hasUnsavedChanges || Boolean(action) || savingAll}
                onClick={saveAllChanges}
              >
                {savingAll
                  ? "Saving..."
                  : `Save draft${pendingChangeCount ? ` (${pendingChangeCount})` : ""}`}
              </Button>
              <Button
                type="button"
                size="sm"
                disabled={!canReviewPublication}
                onClick={reviewPublication}
              >
                Review & publish
              </Button>
            </div>

            {!canReviewPublication && !action && !savingAll && (
              <div className="mt-3 border-t border-border pt-3">
                <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  Before publishing
                </p>
                <div className="flex flex-wrap gap-2">
                  {error && (
                    <IssueButton label="Reload checklist data" onClick={() => void refetch()} />
                  )}
                  {hasUnsavedChanges && (
                    <IssueButton
                      label={`${pendingChangeCount} change${pendingChangeCount === 1 ? "" : "s"} not saved`}
                      onClick={() => void saveAllChanges()}
                    />
                  )}
                  {activeDraftPhases.length === 0 && <IssueButton label="Add an active phase" />}
                  {activeDraftItems.length === 0 && <IssueButton label="Add an active item" />}
                  {!hasUnsavedChanges && !hasDraftDifferences && (
                    <IssueButton label="Make a change before publishing" />
                  )}
                  {emptyActivePhases.map((phase) => (
                    <IssueButton
                      key={phase.id}
                      label={`Phase ${phase.phase_order} has no active items`}
                      onClick={() => revealPhase(phase.id)}
                    />
                  ))}
                  {unassignedStageItems.length > 0 && (
                    <IssueButton
                      label={`${unassignedStageItems.length} item${unassignedStageItems.length === 1 ? "" : "s"} need an operational stage`}
                      onClick={() => firstUnassignedPhaseId && revealPhase(firstUnassignedPhaseId)}
                    />
                  )}
                </div>
              </div>
            )}
          </div>
        )}

        <PublishedChecklistPreview
          templateName={data.template.name}
          versionNumber={data.published.version_number}
          phases={activePublishedPhases}
          items={activePublishedItems}
          busy={Boolean(action) || savingAll}
          onDelete={data.draft ? undefined : (target) => void deleteFromActiveChecklist(target)}
        />

        {data.draft && (
          <>
            <div className="rounded-lg border border-primary/25 bg-primary/5 px-4 py-3 text-sm">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2">
                  <Chip tone="bg-warning-soft text-warning">Editing draft</Chip>
                  <span className="font-medium">Version {data.draft.version_number}</span>
                </div>
                <span className="text-xs text-muted-foreground">
                  {activeDraftPhases.length} active phases · {activeDraftItems.length} active items
                </span>
              </div>
              <p className="mt-1 text-muted-foreground">
                Edit as many phases and items as needed, then use Save draft. Nothing changes for
                AMs or clients until you publish the new version.
              </p>
            </div>

            <div className="rounded-lg border border-border bg-card p-4">
              <div className="mb-3">
                <h2 className="text-sm font-semibold">Add a phase</h2>
                <p className="text-xs text-muted-foreground">
                  New phases and items are added only to this draft.
                </p>
              </div>
              <div className="flex flex-wrap items-end gap-3">
                <div className="min-w-[240px] flex-1 space-y-1.5">
                  <Label htmlFor="new-phase-name">New phase</Label>
                  <Input
                    id="new-phase-name"
                    value={newPhaseName}
                    disabled={Boolean(action) || savingAll}
                    onChange={(event) => setNewPhaseName(event.target.value)}
                    placeholder="Phase name"
                    onKeyDown={(event) => {
                      if (event.key === "Enter") {
                        event.preventDefault();
                        void addPhase();
                      }
                    }}
                  />
                </div>
                <Button
                  type="button"
                  variant="outline"
                  disabled={Boolean(action) || savingAll}
                  onClick={addPhase}
                >
                  <Plus className="size-4" />
                  {action === "add-phase" ? "Adding..." : "Add phase"}
                </Button>
              </div>
            </div>

            <div>
              <div className="mb-3">
                <h2 className="text-sm font-semibold">Edit draft content</h2>
                <p className="text-xs text-muted-foreground">
                  Open a phase to rename, reorder, add, edit, or permanently delete its items.
                </p>
              </div>
              <div className="space-y-3">
                {draftPhases.map((phase, phaseIndex) => {
                  const phaseItems = draftItems.filter((item) => item.phase_id === phase.id);
                  return (
                    <PhaseEditor
                      key={phase.id}
                      phase={phase}
                      items={phaseItems}
                      allDraftItems={draftItems}
                      isFirst={phaseIndex === 0}
                      isLast={phaseIndex === draftPhases.length - 1}
                      busyAction={savingAll ? "save-all" : action}
                      setAction={setAction}
                      onRefresh={refresh}
                      onMovePhase={movePhase}
                      onMoveItem={moveItem}
                      registerPendingSave={registerPendingSave}
                    />
                  );
                })}
              </div>
            </div>
          </>
        )}
      </div>

      <Dialog
        open={publishReviewOpen}
        onOpenChange={(open) => {
          if (action !== "publish-draft") setPublishReviewOpen(open);
        }}
      >
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>Review checklist v{data.draft?.version_number}</DialogTitle>
            <DialogDescription>
              Confirm what will change before this version replaces the active checklist.
            </DialogDescription>
          </DialogHeader>

          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            <ReviewMetric label="Phases added" value={draftReview.phasesAdded} />
            <ReviewMetric label="Phases removed" value={draftReview.phasesRemoved} />
            <ReviewMetric label="Phases changed" value={draftReview.phasesChanged} />
            <ReviewMetric label="Items added" value={draftReview.itemsAdded} />
            <ReviewMetric label="Items removed" value={draftReview.itemsRemoved} />
            <ReviewMetric label="Items changed" value={draftReview.itemsChanged} />
          </div>

          <div className="rounded-lg border border-border bg-muted/30 p-4 text-sm">
            <p className="font-semibold">
              {data.affectedClientCount} client{data.affectedClientCount === 1 ? "" : "s"} will be
              updated
            </p>
            <ul className="mt-2 space-y-1 text-muted-foreground">
              <li>{draftReview.itemsRetained} existing items will keep their progress.</li>
              <li>{draftReview.itemsAdded} new items will start as pending.</li>
              <li>
                {draftReview.itemsRemoved} removed items will leave the active checklist but retain
                their history.
              </li>
            </ul>
          </div>

          <p className="text-sm text-muted-foreground">
            Publishing updates the checklist used by AMs and client profiles. This action cannot be
            undone from this screen.
          </p>

          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              disabled={action === "publish-draft"}
              onClick={() => setPublishReviewOpen(false)}
            >
              Back to editing
            </Button>
            <Button type="button" disabled={action === "publish-draft"} onClick={publishDraft}>
              {action === "publish-draft" ? "Publishing..." : "Publish to all clients"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <AlertDialog
        open={navigationBlocker.status === "blocked"}
        onOpenChange={(open) => {
          if (!open && navigationBlocker.status === "blocked") navigationBlocker.reset();
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Leave without saving?</AlertDialogTitle>
            <AlertDialogDescription>
              You have {pendingChangeCount} unsaved checklist change
              {pendingChangeCount === 1 ? "" : "s"}. Leaving now will discard those edits.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                if (navigationBlocker.status === "blocked") navigationBlocker.reset();
              }}
            >
              Keep editing
            </Button>
            <Button
              type="button"
              variant="destructive"
              onClick={() => {
                if (navigationBlocker.status === "blocked") navigationBlocker.proceed();
              }}
            >
              Leave without saving
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

function IssueButton({ label, onClick }: { label: string; onClick?: () => void }) {
  return (
    <button
      type="button"
      disabled={!onClick}
      onClick={onClick}
      className="rounded-full border border-warning/30 bg-warning/10 px-3 py-1 text-xs font-medium text-warning transition-colors enabled:hover:bg-warning/20 disabled:cursor-default"
    >
      {label}
    </button>
  );
}

function ReviewMetric({ label, value }: { label: string; value: number }) {
  return (
    <div className="rounded-lg border border-border p-3">
      <p className="text-2xl font-semibold tabular-nums">{value}</p>
      <p className="text-xs text-muted-foreground">{label}</p>
    </div>
  );
}

function PublishedChecklistPreview({
  templateName,
  versionNumber,
  phases,
  items,
  busy,
  onDelete,
}: {
  templateName: string;
  versionNumber: number;
  phases: ChecklistTemplatePhase[];
  items: ChecklistTemplateItem[];
  busy: boolean;
  /** Absent while a draft is open: deletions then happen in the draft editor below. */
  onDelete?: ((target: { kind: "phase" | "item"; key: string; label: string }) => void) | undefined;
}) {
  const [isOpen, setIsOpen] = useState(false);

  return (
    <section className="overflow-hidden rounded-lg border border-border bg-card">
      <div className="flex flex-wrap items-center justify-between gap-3 p-5">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <Chip tone="bg-success-soft text-success">Active</Chip>
            <span className="text-sm font-semibold">{templateName}</span>
            <span className="text-xs text-muted-foreground">v{versionNumber}</span>
          </div>
          <p className="mt-1 text-sm text-muted-foreground">
            This is the checklist currently visible to AMs and applied to client profiles.
            {onDelete &&
              " Deleting a phase or item here opens a draft without it for you to publish."}
          </p>
        </div>
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={() => setIsOpen((open) => !open)}
        >
          <Eye className="size-4" />
          {isOpen ? "Hide active checklist" : "View active checklist"}
        </Button>
      </div>

      {isOpen && (
        <div className="space-y-2 border-t border-border bg-muted/10 p-4">
          {phases.length === 0 ? (
            <p className="px-1 py-3 text-sm text-muted-foreground">
              The published checklist has no active phases.
            </p>
          ) : (
            phases
              .slice()
              .sort((a, b) => a.phase_order - b.phase_order)
              .map((phase) => {
                const phaseItems = items
                  .filter((item) => item.phase_id === phase.id)
                  .sort((a, b) => a.item_order - b.item_order);

                return (
                  <details
                    key={phase.id}
                    className="group overflow-hidden rounded-lg border border-border bg-card"
                  >
                    <summary className="flex cursor-pointer list-none items-center gap-3 px-4 py-3 [&::-webkit-details-marker]:hidden">
                      <ChevronDown className="size-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-180" />
                      <span className="text-sm font-medium">
                        Phase {phase.phase_order} — {phase.phase_name}
                      </span>
                      <span className="ml-auto text-xs tabular-nums text-muted-foreground">
                        {phaseItems.length} item{phaseItems.length === 1 ? "" : "s"}
                      </span>
                      {onDelete && (
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          disabled={busy}
                          className="h-7 text-muted-foreground hover:text-destructive"
                          onClick={(event) => {
                            event.preventDefault();
                            onDelete({
                              kind: "phase",
                              key: phase.phase_key,
                              label: phase.phase_name,
                            });
                          }}
                        >
                          <Trash2 className="size-3.5" />
                          Delete phase
                        </Button>
                      )}
                    </summary>
                    <div className="divide-y divide-border border-t border-border">
                      {phaseItems.length === 0 ? (
                        <p className="px-4 py-3 text-sm text-muted-foreground">
                          No active items in this phase.
                        </p>
                      ) : (
                        phaseItems.map((item) => (
                          <div key={item.id} className="flex items-start gap-3 px-4 py-2.5 text-sm">
                            <span className="w-7 shrink-0 text-xs tabular-nums text-muted-foreground">
                              {item.item_order}.
                            </span>
                            <span className="flex-1">{item.item_text}</span>
                            <Chip tone="bg-muted text-muted-foreground">
                              {operationalStageLabel[item.operational_stage_key]}
                            </Chip>
                            {onDelete && (
                              <Button
                                type="button"
                                size="sm"
                                variant="ghost"
                                disabled={busy}
                                className="h-7 text-muted-foreground hover:text-destructive"
                                onClick={() =>
                                  onDelete({
                                    kind: "item",
                                    key: item.item_key,
                                    label: item.item_text,
                                  })
                                }
                              >
                                <Trash2 className="size-3.5" />
                                Delete
                              </Button>
                            )}
                          </div>
                        ))
                      )}
                    </div>
                  </details>
                );
              })
          )}
        </div>
      )}
    </section>
  );
}

function PhaseEditor({
  phase,
  items,
  allDraftItems,
  isFirst,
  isLast,
  busyAction,
  setAction,
  onRefresh,
  onMovePhase,
  onMoveItem,
  registerPendingSave,
}: {
  phase: ChecklistTemplatePhase;
  items: ChecklistTemplateItem[];
  allDraftItems: ChecklistTemplateItem[];
  isFirst: boolean;
  isLast: boolean;
  busyAction: string | null;
  setAction: (action: string | null) => void;
  onRefresh: () => Promise<void>;
  onMovePhase: (phaseId: string, direction: -1 | 1) => Promise<void>;
  onMoveItem: (itemId: string, direction: -1 | 1) => Promise<void>;
  registerPendingSave: RegisterPendingSave;
}) {
  const phaseDraft = useDraftFields({ name: phase.phase_name, active: phase.is_active });
  const { name: phaseName, active: phaseActive } = phaseDraft.values;
  const [newItemText, setNewItemText] = useState("");
  const [newItemStage, setNewItemStage] = useState<OperationalStageKey>(
    items.find((item) => item.operational_stage_key !== "needs_review")?.operational_stage_key ??
      "needs_review",
  );
  const [phaseOpen, setPhaseOpen] = useState(isFirst);

  async function savePhase() {
    const name = phaseName.trim();
    if (!name) {
      toast.error("Phase name is required");
      return false;
    }

    setAction(`save-phase-${phase.id}`);
    const ok = await runWrite(
      supabase
        .from("checklist_template_phases")
        .update({ phase_name: name, is_active: phaseActive })
        .eq("id", phase.id),
      { error: "Couldn't save this phase", success: "Phase saved" },
    );
    if (ok) {
      phaseDraft.reset({ name, active: phaseActive });
      await onRefresh();
    }
    setAction(null);
    return ok;
  }

  async function addItem() {
    const itemText = newItemText.trim();
    if (!itemText) {
      toast.error("Item text is required");
      return false;
    }
    if (newItemStage === "needs_review") {
      toast.error("Select the operational stage for this item");
      return false;
    }

    setAction(`add-item-${phase.id}`);
    const itemOrder = Math.max(0, ...allDraftItems.map((item) => item.item_order)) + 1;
    const ok = await runWrite(
      supabase.from("checklist_template_items").insert({
        template_version_id: phase.template_version_id,
        phase_id: phase.id,
        item_key: `item-${crypto.randomUUID()}`,
        phase_number: phase.phase_order,
        phase_name: phase.phase_name,
        item_order: itemOrder,
        item_text: itemText,
        operational_stage_key: newItemStage,
        is_required: true,
      }),
      { error: "Couldn't add this checklist item", success: "Checklist item added" },
    );
    if (ok) {
      setNewItemText("");
      await onRefresh();
    }
    setAction(null);
    return ok;
  }

  usePendingSave(
    `phase-${phase.id}`,
    phaseDraft.dirty,
    `Phase ${phase.phase_order}`,
    savePhase,
    registerPendingSave,
  );
  usePendingSave(
    `new-item-${phase.id}`,
    Boolean(newItemText.trim()),
    `New item in phase ${phase.phase_order}`,
    addItem,
    registerPendingSave,
  );

  async function deletePhase() {
    const confirmed = window.confirm(
      `Delete phase "${phase.phase_name}" permanently?\n\n` +
        `${items.length} checklist item${items.length === 1 ? "" : "s"} in this phase will also be deleted from the draft.`,
    );
    if (!confirmed) return;

    setAction(`delete-phase-${phase.id}`);
    const ok = await runWrite(
      supabase.from("checklist_template_phases").delete().eq("id", phase.id),
      { error: "Couldn't delete this phase", success: "Phase deleted" },
    );
    if (ok) await onRefresh();
    setAction(null);
  }

  return (
    <details
      id={`checklist-phase-${phase.id}`}
      open={phaseOpen}
      onToggle={(event) => setPhaseOpen(event.currentTarget.open)}
      className={`group overflow-hidden rounded-lg border bg-card ${phase.is_active ? "border-border" : "border-dashed border-border opacity-75"}`}
    >
      <summary className="flex cursor-pointer list-none items-center gap-3 px-4 py-3 [&::-webkit-details-marker]:hidden">
        <ChevronDown className="size-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-180" />
        <span className="text-sm font-semibold">
          Phase {phase.phase_order} — {phase.phase_name}
        </span>
        {!phase.is_active && <Chip tone="bg-muted text-muted-foreground">Inactive</Chip>}
        <span className="ml-auto text-xs tabular-nums text-muted-foreground">
          {items.length} item{items.length === 1 ? "" : "s"}
        </span>
      </summary>
      <div className="space-y-3 border-b border-border bg-muted/20 p-4">
        <div className="flex flex-wrap items-end gap-3">
          <div className="flex gap-1">
            <Button
              type="button"
              size="icon"
              variant="outline"
              disabled={isFirst || Boolean(busyAction)}
              onClick={() => onMovePhase(phase.id, -1)}
              aria-label="Move phase up"
            >
              <ArrowUp className="size-4" />
            </Button>
            <Button
              type="button"
              size="icon"
              variant="outline"
              disabled={isLast || Boolean(busyAction)}
              onClick={() => onMovePhase(phase.id, 1)}
              aria-label="Move phase down"
            >
              <ArrowDown className="size-4" />
            </Button>
          </div>
          <div className="min-w-[240px] flex-1 space-y-1.5">
            <Label>Phase {phase.phase_order}</Label>
            <Input
              value={phaseName}
              disabled={Boolean(busyAction)}
              onChange={(event) => phaseDraft.setField("name", event.target.value)}
            />
          </div>
          <label className="flex h-9 items-center gap-2 text-sm">
            <Switch
              checked={phaseActive}
              disabled={Boolean(busyAction)}
              onCheckedChange={(value) => phaseDraft.setField("active", value)}
            />
            Active
          </label>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={Boolean(busyAction)}
            onClick={savePhase}
          >
            {busyAction === `save-phase-${phase.id}` ? "Saving..." : "Save phase"}
          </Button>
          <Button
            type="button"
            size="sm"
            variant="destructive"
            disabled={Boolean(busyAction)}
            onClick={deletePhase}
            aria-label={`Delete phase ${phase.phase_name}`}
            title="Delete phase permanently"
          >
            <Trash2 className="size-4" />
            Delete phase
          </Button>
        </div>
        <div className="grid gap-2 md:grid-cols-[minmax(260px,1fr)_240px_auto] md:items-end">
          <div className="min-w-[260px] flex-1 space-y-1.5">
            <Label htmlFor={`new-item-${phase.id}`}>New checklist item</Label>
            <Input
              id={`new-item-${phase.id}`}
              value={newItemText}
              disabled={Boolean(busyAction)}
              onChange={(event) => setNewItemText(event.target.value)}
              placeholder="Describe the required action"
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  void addItem();
                }
              }}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor={`new-item-stage-${phase.id}`}>Operational stage</Label>
            <select
              id={`new-item-stage-${phase.id}`}
              value={newItemStage}
              disabled={Boolean(busyAction)}
              onChange={(event) => setNewItemStage(event.target.value as OperationalStageKey)}
              className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm shadow-sm focus:outline-none focus:ring-1 focus:ring-ring"
            >
              <option value="needs_review" disabled>
                Select a stage
              </option>
              {OPERATIONAL_STAGE_OPTIONS.map((stage) => (
                <option key={stage} value={stage}>
                  {operationalStageLabel[stage]}
                </option>
              ))}
            </select>
          </div>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={Boolean(busyAction)}
            onClick={addItem}
          >
            <Plus className="size-4" />
            {busyAction === `add-item-${phase.id}` ? "Adding..." : "Add item"}
          </Button>
        </div>
      </div>

      {items.length === 0 ? (
        <p className="px-4 py-3 text-sm text-muted-foreground">No items in this phase.</p>
      ) : (
        <div className="divide-y divide-border">
          {items.map((item, itemIndex) => (
            <ItemEditor
              key={item.id}
              item={item}
              isFirst={itemIndex === 0}
              isLast={itemIndex === items.length - 1}
              busyAction={busyAction}
              setAction={setAction}
              onRefresh={onRefresh}
              onMove={onMoveItem}
              registerPendingSave={registerPendingSave}
            />
          ))}
        </div>
      )}
    </details>
  );
}

function ItemEditor({
  item,
  isFirst,
  isLast,
  busyAction,
  setAction,
  onRefresh,
  onMove,
  registerPendingSave,
}: {
  item: ChecklistTemplateItem;
  isFirst: boolean;
  isLast: boolean;
  busyAction: string | null;
  setAction: (action: string | null) => void;
  onRefresh: () => Promise<void>;
  onMove: (itemId: string, direction: -1 | 1) => Promise<void>;
  registerPendingSave: RegisterPendingSave;
}) {
  const itemDraft = useDraftFields({
    text: item.item_text,
    active: item.is_active,
    stage: item.operational_stage_key,
  });
  const { text: itemText, active, stage } = itemDraft.values;

  async function saveItem() {
    const text = itemText.trim();
    if (!text) {
      toast.error("Item text is required");
      return false;
    }
    if (stage === "needs_review") {
      toast.error("Select the operational stage for this item");
      return false;
    }

    setAction(`save-item-${item.id}`);
    const ok = await runWrite(
      supabase
        .from("checklist_template_items")
        .update({
          item_text: text,
          operational_stage_key: stage,
          is_required: true,
          is_active: active,
        })
        .eq("id", item.id),
      { error: "Couldn't save this checklist item", success: "Checklist item saved" },
    );
    if (ok) {
      itemDraft.reset({ text, active, stage });
      await onRefresh();
    }
    setAction(null);
    return ok;
  }

  usePendingSave(`item-${item.id}`, itemDraft.dirty, item.item_text, saveItem, registerPendingSave);

  async function deleteItem() {
    const confirmed = window.confirm(
      `Delete "${item.item_text}" permanently from this checklist draft?`,
    );
    if (!confirmed) return;

    setAction(`delete-item-${item.id}`);
    const ok = await runWrite(
      supabase.from("checklist_template_items").delete().eq("id", item.id),
      { error: "Couldn't delete this checklist item", success: "Checklist item deleted" },
    );
    if (ok) await onRefresh();
    setAction(null);
  }

  return (
    <div className={`space-y-2 px-4 py-3 ${item.is_active ? "" : "bg-muted/20 opacity-70"}`}>
      <div className="flex items-start gap-2">
        <span className="mt-2 w-7 shrink-0 text-xs tabular-nums text-muted-foreground">
          {item.item_order}.
        </span>
        <Textarea
          rows={2}
          value={itemText}
          disabled={Boolean(busyAction)}
          onChange={(event) => itemDraft.setField("text", event.target.value)}
          className="min-h-16 flex-1 text-sm"
        />
        <div className="flex shrink-0 gap-1">
          <Button
            type="button"
            size="icon"
            variant="ghost"
            disabled={isFirst || Boolean(busyAction)}
            onClick={() => onMove(item.id, -1)}
            aria-label="Move item up"
          >
            <ArrowUp className="size-4" />
          </Button>
          <Button
            type="button"
            size="icon"
            variant="ghost"
            disabled={isLast || Boolean(busyAction)}
            onClick={() => onMove(item.id, 1)}
            aria-label="Move item down"
          >
            <ArrowDown className="size-4" />
          </Button>
        </div>
      </div>
      <div className="flex flex-wrap items-end justify-end gap-4">
        <div className="mr-auto min-w-[220px] space-y-1.5 pl-9">
          <Label htmlFor={`item-stage-${item.id}`}>Operational stage</Label>
          <select
            id={`item-stage-${item.id}`}
            value={stage}
            disabled={Boolean(busyAction)}
            onChange={(event) =>
              itemDraft.setField("stage", event.target.value as OperationalStageKey)
            }
            className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm shadow-sm focus:outline-none focus:ring-1 focus:ring-ring"
          >
            <option value="needs_review" disabled>
              Select a stage
            </option>
            {OPERATIONAL_STAGE_OPTIONS.map((stageOption) => (
              <option key={stageOption} value={stageOption}>
                {operationalStageLabel[stageOption]}
              </option>
            ))}
          </select>
        </div>
        <label className="flex items-center gap-2 text-xs text-muted-foreground">
          <Switch
            checked={active}
            disabled={Boolean(busyAction)}
            onCheckedChange={(value) => itemDraft.setField("active", value)}
          />
          Active
        </label>
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={Boolean(busyAction)}
          onClick={saveItem}
        >
          {busyAction === `save-item-${item.id}`
            ? "Saving..."
            : itemDraft.dirty
              ? "Save changes"
              : "Save item"}
        </Button>
        <Button
          type="button"
          size="sm"
          variant="destructive"
          disabled={Boolean(busyAction)}
          onClick={deleteItem}
          aria-label={`Delete checklist item ${item.item_text}`}
          title="Delete item permanently"
        >
          <Trash2 className="size-4" />
          Delete item
        </Button>
      </div>
    </div>
  );
}

function useDraftFields<T extends DraftFields>(saved: T) {
  const [state, setState] = useState({ base: saved, values: saved });
  const rebased = rebaseDraftFields(state, saved);
  if (rebased !== state) setState(rebased);

  return {
    values: rebased.values,
    dirty: !sameDraftFields(rebased.values, saved),
    setField: <K extends keyof T>(key: K, value: T[K]) => {
      setState((current) => ({ ...current, values: { ...current.values, [key]: value } }));
    },
    reset: (values: T) => setState((current) => ({ ...current, values })),
  };
}

type PendingSave = { label: string; save: () => Promise<boolean> };
type RegisterPendingSave = (id: string, pending: PendingSave | null) => void;

function usePendingSave(
  id: string,
  dirty: boolean,
  label: string,
  save: () => Promise<boolean>,
  register: RegisterPendingSave,
) {
  const saveRef = useRef(save);
  saveRef.current = save;
  useEffect(() => {
    register(id, dirty ? { label, save: () => saveRef.current() } : null);
    return () => register(id, null);
  }, [id, dirty, label, register]);
}
