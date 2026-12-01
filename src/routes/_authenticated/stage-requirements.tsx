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
import { Button, buttonVariants } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Input } from "@/components/ui/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { requireCapabilityAccess } from "@/features/management/authorization";
import { useStageRequirements } from "@/features/operations/api/requirement-queries";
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

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : "Something went wrong.";
}

function StageRequirementsPage() {
  const [tab, setTab] = useState<RequirementStage>("Onboarding");
  const query = useStageRequirements();
  const mutations = useStageRequirementMutations();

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
    <div className="space-y-5">
      <PageHeader
        title="Settings"
        section="settings"
        description="What each delivery stage needs. When every requirement of a client's current stage is approved, the client moves to the next stage automatically."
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
          className="space-y-5"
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
}: {
  stage: RequirementStage;
  active: StageRequirement[];
  archived: StageRequirement[];
  mutations: Mutations;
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
    <div className="space-y-4">
      <section className="overflow-hidden rounded-xl bg-card shadow-card">
        <div className="flex flex-wrap items-center gap-2 border-b border-border px-4 py-3">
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

        {active.length === 0 ? (
          <div className="px-6 py-10 text-center">
            <ListChecks className="mx-auto size-8 text-muted-foreground" aria-hidden="true" />
            <p className="mt-3 text-sm text-muted-foreground">{NO_REQUIREMENTS_TEXT}</p>
          </div>
        ) : (
          <ol className="divide-y divide-border">
            {active.map((entry, index) => (
              <li key={entry.id} className="px-4 py-2.5">
                {editingId === entry.id ? (
                  <RenameRow
                    entry={entry}
                    mutations={mutations}
                    onDone={() => setEditingId(null)}
                  />
                ) : (
                  <div className="flex items-center gap-2">
                    <span className="w-5 shrink-0 text-xs text-muted-foreground tabular-nums">
                      {index + 1}
                    </span>
                    <p className="min-w-0 flex-1 truncate text-sm font-semibold">{entry.name}</p>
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
        )}

        <AddRow stage={stage} mutations={mutations} />
      </section>

      {archived.length > 0 && (
        <Collapsible className="overflow-hidden rounded-xl bg-card shadow-card">
          <CollapsibleTrigger className="group flex w-full items-center gap-2 px-4 py-3 text-left text-xs font-semibold text-muted-foreground transition-colors hover:bg-muted/40 focus-visible:ring-[3px] focus-visible:ring-ring focus-visible:outline-none">
            <ChevronRight
              className="size-4 transition-transform group-data-[state=open]:rotate-90"
              aria-hidden="true"
            />
            Deleted · {archived.length}
          </CollapsibleTrigger>
          <CollapsibleContent>
            <ul className="divide-y divide-border border-t border-border">
              {archived.map((entry) => (
                <li key={entry.id} className="flex items-center gap-2 px-4 py-2.5">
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

function AddRow({ stage, mutations }: { stage: RequirementStage; mutations: Mutations }) {
  const id = useId();
  const [name, setName] = useState("");
  const saving = mutations.create.isPending;

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!name.trim()) return;
    try {
      const result = await mutations.create.mutateAsync({ stage, name });
      if (result.outcome === "created") toast.success(`"${result.name}" added to ${stage}`);
      else if (result.outcome === "restored") toast.success(`"${result.name}" restored`);
      else toast.info(`"${result.name}" is already in ${stage}`);
      setName("");
    } catch (error) {
      toast.error("Couldn't add this requirement", { description: errorMessage(error) });
    }
  }

  return (
    <form
      onSubmit={submit}
      className="flex flex-wrap items-center gap-2 border-t border-border bg-sunk/50 px-4 py-3 dark:bg-fill/40"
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
      <Button type="submit" size="sm" variant="cta" disabled={saving || !name.trim()}>
        <Plus className="size-4" />
        {saving ? "Adding..." : "Add"}
      </Button>
      <p className="basis-full text-xs text-muted-foreground">
        Every client gets it as Not started. No client changes stage when you add one.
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
