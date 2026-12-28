import { useId, useMemo, useState, type FormEvent, type KeyboardEvent } from "react";
import { createFileRoute } from "@tanstack/react-router";
import {
  ArchiveRestore,
  ArrowDown,
  ArrowUp,
  ChevronRight,
  ListChecks,
  Pencil,
  Plus,
  Trash2,
} from "lucide-react";
import { toast } from "sonner";
import { EmptyState } from "@/components/app/empty-state";
import { PageHeader } from "@/components/app/page-band";
import { QueryFeedback } from "@/components/app/query-feedback";
import { phaseTone, toneFill } from "@/components/app/status-tone";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Chip } from "@/components/app/chip";
import { Button, buttonVariants } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { requireCapabilityAccess } from "@/features/management/authorization";
import {
  useCloseModelScopeMutations,
  useRequirementCloseModelTags,
} from "@/features/operations/api/close-model-scope-queries";
import {
  useRequirementGrid,
  useStageRequirements,
} from "@/features/operations/api/requirement-queries";
import {
  REQUIREMENT_NAME_MAX_LENGTH,
  useStageRequirementMutations,
} from "@/features/operations/api/stage-requirement-mutations";
import {
  NO_REQUIREMENTS_TEXT,
  REQUIREMENT_STAGES,
  nextStage,
  stageIndex,
  type RequirementStage,
  type StageRequirement,
} from "@/features/operations/model/requirements";
import {
  APPLIES_TO_HELP,
  appliesToDraft,
  appliesToLabels,
  appliesToRpcIds,
  appliesToSummary,
  canSaveAppliesTo,
  tagsByRequirement,
  type AppliesToDraft,
  type AppliesToMode,
} from "@/features/operations/model/close-model-scope";
import {
  clientsLosingWork,
  clientsLosingWorkText,
} from "@/features/operations/model/requirement-safeguards";
import { useClientOverview } from "@/features/portfolio/queries";
import { useCloseModels, type CloseModel } from "@/features/portfolio/close-models";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/_authenticated/stage-requirements")({
  head: () => ({
    meta: [
      { title: "Stage requirements | Media Buying Hub" },
      {
        name: "description",
        content: "Manage what each delivery stage needs before a client moves to the next stage.",
      },
    ],
  }),
  beforeLoad: requireCapabilityAccess("process.manage"),
  component: StageRequirementsPage,
});

type Mutations = ReturnType<typeof useStageRequirementMutations>;
type ScopeMutations = ReturnType<typeof useCloseModelScopeMutations>;

/** Close model tags and the close model list, shared by every stage panel. */
type Scope = {
  tags: Map<string, string[]>;
  closeModels: CloseModel[];
  /** True while the tags or the close model list load (chips wait). */
  loading: boolean;
  /** Set when the tags or the close model list failed to load. */
  failed: boolean;
  mutations: ScopeMutations;
};

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : "Something went wrong.";
}

function StageRequirementsPage() {
  const [tab, setTab] = useState<RequirementStage>("Onboarding");
  const query = useStageRequirements();
  const mutations = useStageRequirementMutations();
  const tagsQuery = useRequirementCloseModelTags();
  const closeModelsQuery = useCloseModels();
  const scopeMutations = useCloseModelScopeMutations();
  const scope = useMemo<Scope>(
    () => ({
      tags: tagsByRequirement(tagsQuery.data),
      closeModels: closeModelsQuery.data ?? [],
      loading: tagsQuery.isPending || closeModelsQuery.isPending,
      failed: tagsQuery.isError || closeModelsQuery.isError,
      mutations: scopeMutations,
    }),
    [
      tagsQuery.data,
      tagsQuery.isPending,
      tagsQuery.isError,
      closeModelsQuery.data,
      closeModelsQuery.isPending,
      closeModelsQuery.isError,
      scopeMutations,
    ],
  );

  const byStage = useMemo(() => {
    const map = new Map<
      RequirementStage,
      { active: StageRequirement[]; archived: StageRequirement[] }
    >(REQUIREMENT_STAGES.map((stage) => [stage, { active: [], archived: [] }]));
    const sorted = [...(query.data ?? [])].sort(
      (a, b) => a.sort_order - b.sort_order || a.name.localeCompare(b.name),
    );
    for (const requirement of sorted) {
      const bucket = map.get(requirement.stage as RequirementStage);
      if (!bucket) continue;
      (requirement.archived_at === null ? bucket.active : bucket.archived).push(requirement);
    }
    return map;
  }, [query.data]);

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Settings"
        title="Stage requirements"
        description="What each delivery stage needs. Each requirement applies to all close models or only to the ones you pick. A client sees only the requirements of its close model."
      />

      {query.isPending || query.isError ? (
        <QueryFeedback
          error={query.isError}
          loadingLabel="Loading stage requirements..."
          errorLabel="Couldn't load the stage requirements."
          onRetry={() => void query.refetch()}
          retrying={query.isFetching}
        />
      ) : (
        <Tabs
          value={tab}
          onValueChange={(value) => setTab(value as RequirementStage)}
          className="space-y-6"
        >
          <div className="-mx-4 overflow-x-auto px-4 [scrollbar-width:none] sm:mx-0 sm:px-0 [&::-webkit-scrollbar]:hidden">
            <TabsList aria-label="Stages">
              {REQUIREMENT_STAGES.map((stage) => {
                const count = byStage.get(stage)?.active.length ?? 0;
                return (
                  <TabsTrigger key={stage} value={stage} className="gap-1.5">
                    {stage}
                    <span className="text-xs font-normal text-muted-foreground tabular-nums">
                      {count}
                    </span>
                  </TabsTrigger>
                );
              })}
            </TabsList>
          </div>
          {REQUIREMENT_STAGES.map((stage) => (
            <TabsContent key={stage} value={stage} className="mt-0">
              <StagePanel
                stage={stage}
                active={byStage.get(stage)?.active ?? []}
                archived={byStage.get(stage)?.archived ?? []}
                mutations={mutations}
                scope={scope}
              />
            </TabsContent>
          ))}
        </Tabs>
      )}
    </div>
  );
}

function StagePanel({
  stage,
  active,
  archived,
  mutations,
  scope,
}: {
  stage: RequirementStage;
  active: StageRequirement[];
  archived: StageRequirement[];
  mutations: Mutations;
  scope: Scope;
}) {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [toDelete, setToDelete] = useState<StageRequirement | null>(null);
  const next = nextStage(stage);

  async function move(index: number, offset: -1 | 1) {
    const target = index + offset;
    if (target < 0 || target >= active.length) return;
    const ids = active.map((entry) => entry.id);
    [ids[index], ids[target]] = [ids[target]!, ids[index]!];
    setBusyId(active[index]!.id);
    try {
      await mutations.reorder.mutateAsync({ stage, ids });
    } catch (error) {
      toast.error("Couldn't reorder the requirements", { description: errorMessage(error) });
    } finally {
      setBusyId(null);
    }
  }

  async function setArchived(entry: StageRequirement, archive: boolean) {
    setBusyId(entry.id);
    try {
      await mutations.setArchived.mutateAsync({ id: entry.id, archived: archive });
      toast.success(archive ? `"${entry.name}" deleted` : `"${entry.name}" restored`);
    } catch (error) {
      toast.error(`Couldn't ${archive ? "delete" : "restore"} "${entry.name}"`, {
        description: errorMessage(error),
      });
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="space-y-6">
      <section className="overflow-hidden rounded-xl bg-card shadow-card">
        <div className="flex flex-wrap items-center gap-2 border-b border-separator px-4 py-3">
          <span
            aria-hidden="true"
            className={cn("size-2.5 rounded-[3px]", toneFill[phaseTone[stage]])}
          />
          <h2 className="flex-1 text-[15px] font-semibold">
            {stageIndex(stage) + 1} · {stage}
          </h2>
          <p className="text-xs text-muted-foreground">
            {active.length === 0
              ? "Moves manually"
              : next
                ? `All approved moves the client to ${next}`
                : "Last stage"}
          </p>
        </div>

        {scope.failed && (
          <p
            role="alert"
            className="border-b border-separator px-4 py-2.5 text-xs text-destructive"
          >
            Couldn't load which close models each requirement applies to. Reload the page to try
            again.
          </p>
        )}

        {active.length === 0 ? (
          <EmptyState compact icon={ListChecks} title={NO_REQUIREMENTS_TEXT} />
        ) : (
          <>
            <div
              aria-hidden="true"
              className="hidden h-9 items-center gap-2 border-b border-separator bg-sunk px-4 text-xs font-semibold text-muted-foreground md:flex dark:bg-fill"
            >
              <span className="w-5 shrink-0">#</span>
              <span className="min-w-0 flex-1">Requirement</span>
              <span className="w-[min(320px,40%)] shrink-0">Applies to</span>
              <span className="w-[178px] shrink-0" />
            </div>
            <ol className="divide-y divide-separator">
              {active.map((entry, index) => (
                <li key={entry.id} className="min-h-11 px-4 py-2.5">
                  {editingId === entry.id ? (
                    <RenameRow
                      entry={entry}
                      mutations={mutations}
                      onDone={() => setEditingId(null)}
                    />
                  ) : (
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5 md:flex-nowrap">
                      <span className="w-5 shrink-0 text-xs text-muted-foreground tabular-nums">
                        {index + 1}
                      </span>
                      <p className="min-w-0 flex-1 truncate text-sm font-semibold">{entry.name}</p>
                      <AppliesTo entry={entry} scope={scope} />
                      <div className="flex shrink-0 items-center gap-0.5">
                        <Button
                          type="button"
                          size="icon"
                          variant="ghost"
                          className="size-8"
                          aria-label={`Move ${entry.name} up`}
                          disabled={index === 0 || busyId !== null}
                          onClick={() => void move(index, -1)}
                        >
                          <ArrowUp />
                        </Button>
                        <Button
                          type="button"
                          size="icon"
                          variant="ghost"
                          className="size-8"
                          aria-label={`Move ${entry.name} down`}
                          disabled={index === active.length - 1 || busyId !== null}
                          onClick={() => void move(index, 1)}
                        >
                          <ArrowDown />
                        </Button>
                        <Button
                          type="button"
                          size="icon"
                          variant="ghost"
                          className="size-8"
                          aria-label={`Rename ${entry.name}`}
                          disabled={busyId === entry.id}
                          onClick={() => setEditingId(entry.id)}
                        >
                          <Pencil />
                        </Button>
                        <Button
                          type="button"
                          size="icon"
                          variant="ghost"
                          className="size-8 text-destructive hover:text-destructive"
                          aria-label={`Delete ${entry.name}`}
                          disabled={busyId === entry.id}
                          onClick={() => setToDelete(entry)}
                        >
                          <Trash2 />
                        </Button>
                      </div>
                    </div>
                  )}
                </li>
              ))}
            </ol>
          </>
        )}

        <AddRow stage={stage} mutations={mutations} scope={scope} />
      </section>

      {archived.length > 0 && (
        <Collapsible className="overflow-hidden rounded-xl bg-card shadow-card">
          <CollapsibleTrigger className="group flex min-h-11 w-full items-center gap-2 px-4 py-2.5 text-left text-[13px] font-semibold text-muted-foreground transition-colors hover:bg-muted/40 focus-visible:ring-[3px] focus-visible:ring-ring focus-visible:outline-none">
            <ChevronRight
              className="size-4 transition-transform group-data-[state=open]:rotate-90"
              aria-hidden="true"
            />
            Deleted · {archived.length}
          </CollapsibleTrigger>
          <CollapsibleContent>
            <ul className="divide-y divide-separator border-t border-separator">
              {archived.map((entry) => (
                <li key={entry.id} className="flex min-h-11 items-center gap-2 px-4 py-2.5">
                  <p className="min-w-0 flex-1 truncate text-sm font-semibold text-muted-foreground">
                    {entry.name}
                  </p>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={busyId === entry.id}
                    onClick={() => void setArchived(entry, false)}
                  >
                    <ArchiveRestore className="size-4" />
                    Restore
                  </Button>
                </li>
              ))}
            </ul>
          </CollapsibleContent>
        </Collapsible>
      )}

      <AlertDialog open={toDelete !== null} onOpenChange={(open) => !open && setToDelete(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete "{toDelete?.name}"?</AlertDialogTitle>
            <AlertDialogDescription>
              It leaves every client's checklist and the {stage} counts. Statuses already set stay
              in each client's history, and you can restore it later. No client changes stage now.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              className={buttonVariants({ variant: "destructive" })}
              onClick={() => {
                const entry = toDelete;
                setToDelete(null);
                if (entry) void setArchived(entry, true);
              }}
            >
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

/** "Add a requirement" starts as All close models. */
const APPLIES_TO_ALL: AppliesToDraft = { mode: "all", selected: [] };

function AddRow({
  stage,
  mutations,
  scope,
}: {
  stage: RequirementStage;
  mutations: Mutations;
  scope: Scope;
}) {
  const id = useId();
  const [name, setName] = useState("");
  const [draft, setDraft] = useState<AppliesToDraft>(APPLIES_TO_ALL);
  const appliesTo = appliesToLabels(
    appliesToSummary(appliesToRpcIds(draft), scope.closeModels),
  ).join(", ");
  const saving = mutations.create.isPending;

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!name.trim() || !canSaveAppliesTo(draft)) return;
    try {
      const result = await mutations.create.mutateAsync({
        stage,
        name,
        closeModelIds: appliesToRpcIds(draft),
      });
      if (result.scopeError)
        toast.error(`"${result.name}" added, but where it applies wasn't saved`, {
          description: `${result.scopeError} Set it with Edit in the list.`,
        });
      else if (result.outcome === "created") toast.success(`"${result.name}" added to ${stage}`);
      else if (result.outcome === "restored") toast.success(`"${result.name}" restored`);
      else
        toast.info(`"${result.name}" is already in ${stage}`, {
          description: "Where it applies was not changed.",
        });
      setName("");
      setDraft(APPLIES_TO_ALL);
    } catch (error) {
      toast.error("Couldn't add this requirement", { description: errorMessage(error) });
    }
  }

  return (
    <form
      onSubmit={submit}
      className="flex flex-wrap items-center gap-2 border-t border-separator bg-sunk/50 px-4 py-3 dark:bg-fill/40"
    >
      <label htmlFor={id} className="sr-only">
        New requirement for {stage}
      </label>
      <Input
        id={id}
        value={name}
        maxLength={REQUIREMENT_NAME_MAX_LENGTH}
        onChange={(event) => setName(event.target.value)}
        placeholder={`Add a requirement to ${stage}`}
        autoComplete="off"
        className="h-8 min-w-0 flex-1 basis-48 rounded-lg bg-card"
      />
      <Popover>
        <PopoverTrigger asChild>
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="max-w-full min-w-0"
            disabled={saving || scope.loading || scope.failed}
          >
            <span className="shrink-0 text-muted-foreground">Applies to</span>
            <span className="max-w-48 truncate">
              {canSaveAppliesTo(draft) ? appliesTo : "None checked"}
            </span>
          </Button>
        </PopoverTrigger>
        <PopoverContent align="end" className="w-[min(320px,calc(100vw-32px))] space-y-3 px-4 py-3">
          <p className="text-[15px] font-semibold">Applies to</p>
          <AppliesToFields
            label="the new requirement"
            draft={draft}
            onChange={setDraft}
            closeModels={scope.closeModels}
          />
        </PopoverContent>
      </Popover>
      <Button
        type="submit"
        size="sm"
        variant="cta"
        disabled={saving || !name.trim() || !canSaveAppliesTo(draft)}
      >
        <Plus className="size-4" />
        {saving ? "Adding..." : "Add"}
      </Button>
      <p className="basis-full text-xs text-muted-foreground">
        {draft.mode === "all"
          ? "Every client gets it"
          : "Only clients of these close models get it"}{" "}
        as Not started. No client changes stage when you add one.
      </p>
    </form>
  );
}

function RenameRow({
  entry,
  mutations,
  onDone,
}: {
  entry: StageRequirement;
  mutations: Mutations;
  onDone: () => void;
}) {
  const [name, setName] = useState(entry.name);
  const saving = mutations.rename.isPending;

  async function save(event?: FormEvent) {
    event?.preventDefault();
    if (name.trim() === entry.name) {
      onDone();
      return;
    }
    try {
      await mutations.rename.mutateAsync({ id: entry.id, name });
      toast.success("Requirement renamed");
      onDone();
    } catch (error) {
      toast.error(`Couldn't rename "${entry.name}"`, { description: errorMessage(error) });
    }
  }

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === "Escape") {
      event.preventDefault();
      onDone();
    }
  }

  return (
    <form onSubmit={save} className="flex flex-wrap items-center gap-2">
      <Input
        autoFocus
        aria-label={`New name for ${entry.name}`}
        value={name}
        maxLength={REQUIREMENT_NAME_MAX_LENGTH}
        onChange={(event) => setName(event.target.value)}
        onKeyDown={onKeyDown}
        className="h-8 min-w-0 flex-1 basis-48 rounded-lg bg-card"
      />
      <div className="flex items-center gap-2">
        <Button type="button" size="sm" variant="ghost" onClick={onDone} disabled={saving}>
          Cancel
        </Button>
        <Button type="submit" size="sm" disabled={saving || !name.trim()}>
          {saving ? "Saving..." : "Save"}
        </Button>
      </div>
    </form>
  );
}

/**
 * "Applies to" cell: grey "All close models" chip, or blue chips with the close
 * model names ("All except X" when that is shorter), plus Edit.
 */
function AppliesTo({ entry, scope }: { entry: StageRequirement; scope: Scope }) {
  const tagged = scope.tags.get(entry.id);
  const summary = appliesToSummary(tagged, scope.closeModels);
  const labels = appliesToLabels(summary);
  return (
    <div className="order-last flex basis-full items-center gap-2 pl-7 md:order-none md:w-[min(320px,40%)] md:shrink-0 md:basis-auto md:pl-0">
      <div
        className="flex min-w-0 flex-1 flex-wrap items-center gap-1"
        aria-label={`${entry.name} applies to`}
      >
        {scope.loading ? (
          <span className="h-5 w-28 animate-pulse rounded-full bg-fill" aria-label="Loading" />
        ) : (
          labels.map((label) => (
            <Chip key={label} tone={summary.kind === "all" ? undefined : "bg-info-soft text-info"}>
              {label}
            </Chip>
          ))
        )}
      </div>
      <AppliesToEditor entry={entry} scope={scope} tagged={tagged} />
    </div>
  );
}

/** Edit popover: All close models, or only the checked ones (at least one). */
function AppliesToEditor({
  entry,
  scope,
  tagged,
}: {
  entry: StageRequirement;
  scope: Scope;
  tagged: string[] | undefined;
}) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<AppliesToDraft>({ mode: "all", selected: [] });
  const saving = scope.mutations.setRequirementCloseModels.isPending;

  function onOpenChange(next: boolean) {
    if (next) setDraft(appliesToDraft(tagged, scope.closeModels));
    setOpen(next);
  }

  async function save() {
    try {
      await scope.mutations.setRequirementCloseModels.mutateAsync({
        requirementId: entry.id,
        closeModelIds: appliesToRpcIds(draft),
      });
      toast.success(`"${entry.name}" updated`);
      setOpen(false);
    } catch (error) {
      toast.error(`Couldn't change where "${entry.name}" applies`, {
        description: errorMessage(error),
      });
    }
  }

  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverTrigger asChild>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          className="h-8 shrink-0 px-2 text-primary"
          disabled={scope.loading || scope.failed}
          aria-label={`Edit where ${entry.name} applies`}
        >
          Edit
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-[min(320px,calc(100vw-32px))] p-0">
        <div className="border-b border-separator px-4 py-3">
          <p className="text-[15px] font-semibold">Applies to</p>
          <p className="truncate text-xs text-muted-foreground">{entry.name}</p>
        </div>
        <div className="space-y-3 px-4 py-3">
          <AppliesToFields
            label={entry.name}
            draft={draft}
            onChange={setDraft}
            closeModels={scope.closeModels}
          />
          <LosingWork entry={entry} draft={draft} tagged={tagged} closeModels={scope.closeModels} />
          <p className="text-xs text-muted-foreground">{APPLIES_TO_HELP}</p>
        </div>
        <div className="flex justify-end gap-2 border-t border-separator px-4 py-3">
          <Button
            type="button"
            size="sm"
            variant="ghost"
            onClick={() => setOpen(false)}
            disabled={saving}
          >
            Cancel
          </Button>
          <Button
            type="button"
            size="sm"
            onClick={() => void save()}
            disabled={saving || !canSaveAppliesTo(draft)}
          >
            {saving ? "Saving..." : "Save"}
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}

/** All close models, or only the checked ones (at least one). */
function AppliesToFields({
  label,
  draft,
  onChange,
  closeModels,
}: {
  /** What the choice is about, for screen readers. */
  label: string;
  draft: AppliesToDraft;
  onChange: (draft: AppliesToDraft) => void;
  closeModels: CloseModel[];
}) {
  const id = useId();
  const active = closeModels.filter((model) => model.archived_at === null);

  function toggle(modelId: string, checked: boolean) {
    onChange({
      mode: "only",
      selected: checked
        ? [...draft.selected, modelId]
        : draft.selected.filter((selectedId) => selectedId !== modelId),
    });
  }

  return (
    <>
      <RadioGroup
        value={draft.mode}
        onValueChange={(value) => onChange({ ...draft, mode: value as AppliesToMode })}
        aria-label={`Where ${label} applies`}
      >
        <div className="flex items-center gap-2">
          <RadioGroupItem value="all" id={`${id}-all`} />
          <Label htmlFor={`${id}-all`} className="text-sm font-normal">
            All close models
          </Label>
        </div>
        <div className="flex items-center gap-2">
          <RadioGroupItem value="only" id={`${id}-only`} />
          <Label htmlFor={`${id}-only`} className="text-sm font-normal">
            Only these close models
          </Label>
        </div>
      </RadioGroup>
      {active.length === 0 ? (
        <p className="pl-6 text-xs text-muted-foreground">
          No close models yet. Add them in Settings, Client lists.
        </p>
      ) : (
        <ul
          className={cn(
            "max-h-56 space-y-1.5 overflow-y-auto pl-6",
            draft.mode === "all" && "opacity-60",
          )}
          aria-label="Close models"
        >
          {active.map((model) => {
            const checkboxId = `${id}-${model.id}`;
            return (
              <li key={model.id} className="flex items-center gap-2">
                <Checkbox
                  id={checkboxId}
                  checked={draft.mode === "only" && draft.selected.includes(model.id)}
                  onCheckedChange={(value) => toggle(model.id, value === true)}
                />
                <Label htmlFor={checkboxId} className="truncate text-sm font-normal">
                  {model.name}
                </Label>
              </li>
            );
          })}
        </ul>
      )}
      {draft.mode === "only" && draft.selected.length === 0 && (
        <p role="alert" className="text-xs font-medium text-destructive">
          Check at least one close model.
        </p>
      )}
    </>
  );
}

/** Warns, without blocking, that clients with work on the requirement stop seeing it. */
function LosingWork({
  entry,
  draft,
  tagged,
  closeModels,
}: {
  entry: StageRequirement;
  draft: AppliesToDraft;
  tagged: string[] | undefined;
  closeModels: CloseModel[];
}) {
  const clientsQuery = useClientOverview();
  const rowsQuery = useRequirementGrid();
  if (!canSaveAppliesTo(draft) || draft.mode === "all") return null;
  if (clientsQuery.isPending || rowsQuery.isPending)
    return <p className="text-xs text-muted-foreground">Checking clients with work on this...</p>;
  if (!clientsQuery.data || !rowsQuery.data)
    return (
      <p className="text-xs text-warning">
        Couldn't check which clients already have work on this.
      </p>
    );
  const losing = clientsLosingWork({
    requirementId: entry.id,
    draft,
    tagged,
    closeModels,
    clients: clientsQuery.data,
    rows: rowsQuery.data,
  });
  if (losing.length === 0) return null;
  return (
    <p
      role="status"
      className="rounded-lg bg-warning-soft px-3 py-2 text-xs font-medium text-warning"
    >
      {clientsLosingWorkText(losing)}
    </p>
  );
}
