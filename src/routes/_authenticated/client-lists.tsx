import { useMemo, useState, type FormEvent, type KeyboardEvent } from "react";
import { createFileRoute } from "@tanstack/react-router";
import {
  Archive,
  ArchiveRestore,
  ArrowDown,
  ArrowUp,
  ChevronRight,
  ListOrdered,
  Pencil,
  Plus,
  Upload,
} from "lucide-react";
import { toast } from "sonner";
import { Chip } from "@/components/app/chip";
import { EmptyState } from "@/components/app/empty-state";
import { PageHeader } from "@/components/app/page-band";
import { QueryFeedback } from "@/components/app/query-feedback";
import { StatGrid } from "@/components/app/stat-card";
import { SummaryCard } from "@/components/app/summary-card";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { requireCapabilityAccess } from "@/features/management/authorization";
import {
  useCloseModelChecklists,
  useCloseModelScopeMutations,
  useRequirementCloseModelTags,
} from "@/features/operations/api/close-model-scope-queries";
import { useStageRequirements } from "@/features/operations/api/requirement-queries";
import {
  allCloseModelsCount,
  checklistsById,
  copyRequirementsHint,
  requirementsLabel,
  type CloseModelChecklist,
} from "@/features/operations/model/close-model-scope";
import { useClientPartnerMutations, useClientPartners } from "@/features/portfolio/client-partners";
import { useCloseModelMutations, useCloseModels } from "@/features/portfolio/close-models";
import { useCrmMutations, useCrms } from "@/features/portfolio/crms";
import {
  LOOKUP_NAME_MAX_LENGTH,
  parseLookupNames,
  type LookupEntry,
  type LookupImportResult,
  type useLookupMutations,
} from "@/features/portfolio/lookup-lists";
import { useNicheMutations, useNiches } from "@/features/portfolio/niches";
import { useClientsData } from "@/features/portfolio/queries";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/_authenticated/client-lists")({
  head: () => ({
    meta: [
      { title: "Client lists | Media Buying Hub" },
      {
        name: "description",
        content:
          "Manage the Client Partner, niche, close model and CRM lists used on every client.",
      },
    ],
  }),
  beforeLoad: requireCapabilityAccess("process.manage"),
  component: ClientListsPage,
});

type ListKind = "client_partners" | "niches" | "close_models" | "crms";

type ListCopy = {
  /** "Client Partner" / "Niche" */
  one: string;
  /** "Client Partners" / "Niches" */
  many: string;
  /** Lower-case singular for sentences. */
  oneLower: string;
  /** Lower-case plural for sentences. */
  manyLower: string;
  placeholder: string;
  importExample: string;
};

const COPY: Record<ListKind, ListCopy> = {
  client_partners: {
    one: "Client Partner",
    many: "Client Partners",
    oneLower: "Client Partner",
    manyLower: "Client Partners",
    placeholder: "e.g. Andy Smith",
    importExample: "Andy Smith\nMaria Lopez\nJohn Carter",
  },
  niches: {
    one: "Niche",
    many: "Niches",
    oneLower: "niche",
    manyLower: "niches",
    placeholder: "e.g. Home services",
    importExample: "Finance\nHealth\nHome services",
  },
  close_models: {
    one: "Close model",
    many: "Close models",
    oneLower: "close model",
    manyLower: "close models",
    placeholder: "e.g. Application",
    importExample: "Application\nWebinar\nVSL",
  },
  crms: {
    one: "CRM",
    many: "CRMs",
    oneLower: "CRM",
    manyLower: "CRMs",
    placeholder: "e.g. GoHighLevel",
    importExample: "GoHighLevel\nHubSpot\nSalesforce",
  },
};

/** Max names per import call (import_client_partners, _niches, _close_models, _crms). */
const IMPORT_MAX = 500;

type ListQuery = {
  data: LookupEntry[] | undefined;
  isPending: boolean;
  error: Error | null;
  isFetching?: boolean;
  refetch?: () => unknown;
};
type ListMutations = ReturnType<typeof useLookupMutations>;

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : "Something went wrong.";
}

function clientsLabel(count: number) {
  return `${count} client${count === 1 ? "" : "s"}`;
}

function ClientListsPage() {
  const [tab, setTab] = useState<ListKind>("client_partners");
  const clientsQuery = useClientsData();
  const partnersQuery = useClientPartners();
  const nichesQuery = useNiches();
  const partnerMutations = useClientPartnerMutations();
  const nicheMutations = useNicheMutations();
  const closeModelsQuery = useCloseModels();
  const crmsQuery = useCrms();
  const closeModelMutations = useCloseModelMutations();
  const crmMutations = useCrmMutations();
  const checklistsQuery = useCloseModelChecklists();
  const checklists = useMemo(() => checklistsById(checklistsQuery.data), [checklistsQuery.data]);

  const usage = useMemo(() => {
    const counts: Record<ListKind, Map<string, number>> = {
      client_partners: new Map(),
      niches: new Map(),
      close_models: new Map(),
      crms: new Map(),
    };
    const add = (kind: ListKind, id: string | null) => {
      if (id) counts[kind].set(id, (counts[kind].get(id) ?? 0) + 1);
    };
    for (const { client } of clientsQuery.data ?? []) {
      add("client_partners", client.client_partner_id);
      add("niches", client.niche_id);
      add("close_models", client.close_model_id);
      add("crms", client.crm_id);
    }
    return counts;
  }, [clientsQuery.data]);

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Settings"
        title="Client lists"
        description="The lists offered on every client. Archive entries you no longer use: clients that have them keep them."
      />

      <Tabs value={tab} onValueChange={(value) => setTab(value as ListKind)} className="space-y-6">
        <div className="-mx-4 overflow-x-auto px-4 [scrollbar-width:none] sm:mx-0 sm:px-0 [&::-webkit-scrollbar]:hidden">
          <TabsList aria-label="Lists">
            <TabsTrigger value="client_partners">Client Partners</TabsTrigger>
            <TabsTrigger value="niches">Niches</TabsTrigger>
            <TabsTrigger value="close_models">Close models</TabsTrigger>
            <TabsTrigger value="crms">CRMs</TabsTrigger>
          </TabsList>
        </div>
        <TabsContent value="client_partners" className="mt-0">
          <LookupListPanel
            kind="client_partners"
            query={partnersQuery}
            mutations={partnerMutations}
            usage={usage.client_partners}
            usageLoading={clientsQuery.isPending}
          />
        </TabsContent>
        <TabsContent value="niches" className="mt-0">
          <LookupListPanel
            kind="niches"
            query={nichesQuery}
            mutations={nicheMutations}
            usage={usage.niches}
            usageLoading={clientsQuery.isPending}
          />
        </TabsContent>
        <TabsContent value="close_models" className="mt-0">
          <LookupListPanel
            kind="close_models"
            query={closeModelsQuery}
            mutations={closeModelMutations}
            usage={usage.close_models}
            usageLoading={clientsQuery.isPending}
            checklists={checklistsQuery.isError ? null : checklists}
            checklistsLoading={checklistsQuery.isPending}
          />
        </TabsContent>
        <TabsContent value="crms" className="mt-0">
          <LookupListPanel
            kind="crms"
            query={crmsQuery}
            mutations={crmMutations}
            usage={usage.crms}
            usageLoading={clientsQuery.isPending}
          />
        </TabsContent>
      </Tabs>
    </div>
  );
}

function LookupListPanel({
  kind,
  query,
  mutations,
  usage,
  usageLoading,
  checklists,
  checklistsLoading = false,
}: {
  kind: ListKind;
  query: ListQuery;
  mutations: ListMutations;
  usage: Map<string, number>;
  usageLoading: boolean;
  /**
   * Close models only: client and requirement counts per close model
   * (close_model_checklists, 0027). null when they failed to load; the client
   * count then falls back to `usage`.
   */
  checklists?: Map<string, CloseModelChecklist> | null;
  checklistsLoading?: boolean;
}) {
  const copy = COPY[kind];
  const [addOpen, setAddOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const entries = useMemo(() => query.data ?? [], [query.data]);
  const active = useMemo(() => entries.filter((entry) => entry.archived_at === null), [entries]);
  const archived = useMemo(() => entries.filter((entry) => entry.archived_at !== null), [entries]);
  const assigned = [...usage.values()].reduce((sum, count) => sum + count, 0);
  const usedBy = (id: string) => {
    if (checklists === undefined) return usageLoading ? "…" : clientsLabel(usage.get(id) ?? 0);
    if (checklistsLoading) return "…";
    const checklist = checklists?.get(id);
    if (!checklist) return usageLoading ? "…" : clientsLabel(usage.get(id) ?? 0);
    return `${clientsLabel(checklist.client_count)} · ${requirementsLabel(checklist.requirement_count)}`;
  };

  async function move(index: number, offset: -1 | 1) {
    const target = index + offset;
    if (target < 0 || target >= active.length) return;
    const ids = active.map((entry) => entry.id);
    [ids[index], ids[target]] = [ids[target]!, ids[index]!];
    setBusyId(active[index]!.id);
    try {
      await mutations.reorder.mutateAsync(ids);
    } catch (error) {
      toast.error(`Couldn't reorder the ${copy.manyLower}`, { description: errorMessage(error) });
    } finally {
      setBusyId(null);
    }
  }

  async function setArchived(entry: LookupEntry, archive: boolean) {
    const count = usage.get(entry.id) ?? 0;
    if (
      archive &&
      !window.confirm(
        `Archive "${entry.name}"? ${
          count > 0 ? `The ${clientsLabel(count)} that have it keep it, but it` : "It"
        } can't be assigned again until restored.`,
      )
    ) {
      return;
    }
    setBusyId(entry.id);
    try {
      await mutations.setArchived.mutateAsync({ id: entry.id, archived: archive });
      toast.success(archive ? `"${entry.name}" archived` : `"${entry.name}" restored`);
    } catch (error) {
      toast.error(`Couldn't ${archive ? "archive" : "restore"} "${entry.name}"`, {
        description: errorMessage(error),
      });
    } finally {
      setBusyId(null);
    }
  }

  if (query.isPending) {
    return (
      <QueryFeedback
        error={false}
        loadingLabel={`Loading ${copy.manyLower}...`}
        errorLabel=""
        onRetry={() => undefined}
      />
    );
  }

  if (query.error) {
    return (
      <QueryFeedback
        error
        loadingLabel=""
        errorLabel={`Couldn't load the ${copy.manyLower}: ${query.error.message}`}
        onRetry={() => void query.refetch?.()}
        retrying={query.isFetching ?? false}
      />
    );
  }

  const actions = (
    <>
      <Button type="button" size="sm" variant="outline" onClick={() => setImportOpen(true)}>
        <Upload className="size-4" />
        Import list
      </Button>
      <Button type="button" size="sm" variant="cta" onClick={() => setAddOpen(true)}>
        <Plus className="size-4" />
        Add {copy.oneLower}
      </Button>
    </>
  );

  return (
    <div className="space-y-6">
      <StatGrid count={3}>
        <SummaryCard label={`Active ${copy.manyLower}`} value={String(active.length)} />
        <SummaryCard label="Archived" value={String(archived.length)} />
        <SummaryCard label="Clients assigned" value={usageLoading ? "…" : String(assigned)} />
      </StatGrid>

      {active.length === 0 ? (
        <div className="rounded-xl bg-card shadow-card">
          <EmptyState
            icon={ListOrdered}
            title={`No active ${copy.manyLower}`}
            description="Add them one by one or paste a whole list."
            action={<div className="flex flex-wrap justify-center gap-2">{actions}</div>}
          />
        </div>
      ) : (
        <section className="overflow-hidden rounded-xl bg-card shadow-card">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-separator px-4 py-3">
            <h2 className="text-[15px] font-semibold tracking-[-0.01em]">
              Active · {active.length}
            </h2>
            <div className="flex flex-wrap items-center gap-2">{actions}</div>
          </div>
          <ol className="divide-y divide-separator">
            {active.map((entry, index) => (
              <li key={entry.id} className="min-h-11 px-4 py-2.5">
                {editingId === entry.id ? (
                  <RenameRow
                    entry={entry}
                    copy={copy}
                    mutations={mutations}
                    onDone={() => setEditingId(null)}
                  />
                ) : (
                  <div className="flex items-center gap-2">
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-semibold">{entry.name}</p>
                      <p className="text-xs text-muted-foreground">{usedBy(entry.id)}</p>
                    </div>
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
                        className="size-8"
                        aria-label={`Archive ${entry.name}`}
                        disabled={busyId === entry.id}
                        onClick={() => void setArchived(entry, true)}
                      >
                        <Archive />
                      </Button>
                    </div>
                  </div>
                )}
              </li>
            ))}
          </ol>
        </section>
      )}

      {archived.length > 0 && (
        <Collapsible className="overflow-hidden rounded-xl bg-card shadow-card">
          <CollapsibleTrigger className="group flex min-h-11 w-full items-center gap-2 px-4 py-2.5 text-left text-[13px] font-semibold text-muted-foreground transition-colors hover:bg-muted/40 focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-none">
            <ChevronRight className="size-4 transition-transform group-data-[state=open]:rotate-90" />
            Archived · {archived.length}
          </CollapsibleTrigger>
          <CollapsibleContent>
            <ul className="divide-y divide-separator border-t border-separator">
              {archived.map((entry) => (
                <li key={entry.id} className="flex min-h-11 items-center gap-2 px-4 py-2.5">
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-semibold text-muted-foreground">
                      {entry.name}
                    </p>
                    <p className="text-xs text-muted-foreground">{usedBy(entry.id)}</p>
                  </div>
                  <Chip tone="bg-muted text-muted-foreground">Archived</Chip>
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

      <AddDialog
        open={addOpen}
        onOpenChange={setAddOpen}
        copy={copy}
        mutations={mutations}
        copySources={kind === "close_models" ? active : null}
        checklists={checklists ?? null}
      />
      <ImportDialog
        open={importOpen}
        onOpenChange={setImportOpen}
        copy={copy}
        entries={entries}
        mutations={mutations}
      />
    </div>
  );
}

function RenameRow({
  entry,
  copy,
  mutations,
  onDone,
}: {
  entry: LookupEntry;
  copy: ListCopy;
  mutations: ListMutations;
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
      toast.success(`${copy.one} renamed`);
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
        maxLength={LOOKUP_NAME_MAX_LENGTH}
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

/** "Copy requirements from" value meaning no copy. */
const DONT_COPY = "";

function AddDialog({
  open,
  onOpenChange,
  copy,
  mutations,
  copySources = null,
  checklists = null,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  copy: ListCopy;
  mutations: ListMutations;
  /** Close models only: the active close models to copy requirements from. */
  copySources?: LookupEntry[] | null;
  checklists?: Map<string, CloseModelChecklist> | null;
}) {
  const [name, setName] = useState("");
  const [copyFrom, setCopyFrom] = useState(DONT_COPY);
  const scopeMutations = useCloseModelScopeMutations();
  const saving = mutations.create.isPending || scopeMutations.copyRequirements.isPending;

  function close(next: boolean) {
    if (!next) {
      setName("");
      setCopyFrom(DONT_COPY);
    }
    onOpenChange(next);
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    let result: LookupImportResult;
    try {
      result = await mutations.create.mutateAsync(name);
    } catch (error) {
      toast.error(`Couldn't add this ${copy.oneLower}`, { description: errorMessage(error) });
      return;
    }
    if (result.outcome === "existing") {
      toast.info(`"${result.name}" is already in the list`, {
        description: copyFrom ? "Its requirements were not changed." : undefined,
      });
      close(false);
      return;
    }
    const added = result.outcome === "created" ? "added" : "restored from the archive";
    const source = copySources?.find((entry) => entry.id === copyFrom) ?? null;
    if (source && source.id !== result.id) {
      try {
        const count = await scopeMutations.copyRequirements.mutateAsync({
          target: result.id,
          source: source.id,
        });
        toast.success(`"${result.name}" ${added}`, {
          description: `${requirementsLabel(count)} copied from ${source.name}.`,
        });
      } catch (error) {
        toast.error(`"${result.name}" ${added}, but its requirements weren't copied`, {
          description: `${errorMessage(error)} Set them in Settings, Stage requirements.`,
        });
      }
    } else {
      toast.success(`"${result.name}" ${added}`);
    }
    close(false);
  }

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className="sm:max-w-md">
        <form onSubmit={submit} className="space-y-4">
          <DialogHeader>
            <DialogTitle>Add {copy.oneLower}</DialogTitle>
            <DialogDescription>
              If an archived {copy.oneLower} has this name, it is restored instead.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-1.5">
            <Label htmlFor="lookup-add-name">Name *</Label>
            <Input
              id="lookup-add-name"
              value={name}
              maxLength={LOOKUP_NAME_MAX_LENGTH}
              onChange={(event) => setName(event.target.value)}
              placeholder={copy.placeholder}
              autoComplete="off"
            />
          </div>
          {copySources && open && (
            <CopyRequirementsField
              name={name}
              value={copyFrom}
              onChange={setCopyFrom}
              sources={copySources}
              checklists={checklists}
            />
          )}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => close(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={saving || !name.trim()}>
              {saving ? "Adding..." : "Add"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/**
 * Add close model: which close model's requirements the new one also gets
 * (copy_close_model_requirements). "All close models" requirements apply to
 * every close model anyway.
 */
function CopyRequirementsField({
  name,
  value,
  onChange,
  sources,
  checklists,
}: {
  name: string;
  value: string;
  onChange: (value: string) => void;
  sources: LookupEntry[];
  checklists: Map<string, CloseModelChecklist> | null;
}) {
  const catalogQuery = useStageRequirements();
  const tagsQuery = useRequirementCloseModelTags();
  const source = sources.find((entry) => entry.id === value) ?? null;
  const allCount = allCloseModelsCount(catalogQuery.data, tagsQuery.data);
  const countsReady = !catalogQuery.isPending && !tagsQuery.isPending;
  const failed = catalogQuery.isError || tagsQuery.isError;
  return (
    <div className="space-y-1.5">
      <Label htmlFor="lookup-add-copy">Copy requirements from</Label>
      <select
        id="lookup-add-copy"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        aria-describedby="lookup-add-copy-help"
        className="h-9 w-full cursor-pointer rounded-lg border border-input bg-card px-3 text-sm focus-visible:ring-[3px] focus-visible:ring-ring focus-visible:outline-none"
      >
        <option value={DONT_COPY}>Don't copy</option>
        {sources.map((entry) => (
          <option key={entry.id} value={entry.id}>
            {entry.name}
          </option>
        ))}
      </select>
      <p id="lookup-add-copy-help" className="text-xs text-muted-foreground" aria-live="polite">
        {failed && !source
          ? 'With "Don\'t copy", it starts with only the requirements set to All close models.'
          : !countsReady && !source
            ? "Counting requirements..."
            : copyRequirementsHint({
                name,
                source,
                sourceCount: source
                  ? (checklists?.get(source.id)?.requirement_count ?? null)
                  : null,
                allCount,
              })}
      </p>
    </div>
  );
}

type PreviewStatus = "new" | "restore" | "exists" | "too_long";

const PREVIEW_LABEL: Record<PreviewStatus, { text: string; tone: string }> = {
  new: { text: "New", tone: "bg-success-soft text-success" },
  restore: { text: "Restore", tone: "bg-info-soft text-info" },
  exists: { text: "Already exists", tone: "bg-muted text-muted-foreground" },
  too_long: { text: "Too long", tone: "bg-destructive-soft text-destructive" },
};

function ImportDialog({
  open,
  onOpenChange,
  copy,
  entries,
  mutations,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  copy: ListCopy;
  entries: LookupEntry[];
  mutations: ListMutations;
}) {
  const [text, setText] = useState("");
  const [results, setResults] = useState<LookupImportResult[] | null>(null);
  const importing = mutations.importList.isPending;

  const preview = useMemo(() => {
    const activeNames = new Set(
      entries.filter((entry) => entry.archived_at === null).map((e) => e.name.toLowerCase()),
    );
    const archivedNames = new Set(
      entries.filter((entry) => entry.archived_at !== null).map((e) => e.name.toLowerCase()),
    );
    return parseLookupNames(text).map((name) => {
      const key = name.toLowerCase();
      const status: PreviewStatus =
        name.length > LOOKUP_NAME_MAX_LENGTH
          ? "too_long"
          : activeNames.has(key)
            ? "exists"
            : archivedNames.has(key)
              ? "restore"
              : "new";
      return { name, status };
    });
  }, [entries, text]);

  const tooLong = preview.some((row) => row.status === "too_long");
  const tooMany = preview.length > IMPORT_MAX;
  const changes = preview.filter((row) => row.status === "new" || row.status === "restore").length;

  function close(next: boolean) {
    if (!next) {
      setText("");
      setResults(null);
    }
    onOpenChange(next);
  }

  async function runImport() {
    try {
      const imported = await mutations.importList.mutateAsync(preview.map((row) => row.name));
      setResults(imported);
    } catch (error) {
      toast.error(`Couldn't import the ${copy.manyLower}`, { description: errorMessage(error) });
    }
  }

  const summary = results && {
    created: results.filter((row) => row.outcome === "created"),
    restored: results.filter((row) => row.outcome === "restored"),
    existing: results.filter((row) => row.outcome === "existing"),
  };

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>Import {copy.manyLower}</DialogTitle>
          <DialogDescription>
            Paste one name per line, or separate them with commas. Names already in the list are
            skipped; archived ones are restored.
          </DialogDescription>
        </DialogHeader>

        {summary ? (
          <div className="space-y-3" role="status">
            <div className="grid grid-cols-3 gap-2">
              <ImportCount label="Created" count={summary.created.length} />
              <ImportCount label="Restored" count={summary.restored.length} />
              <ImportCount label="Already existed" count={summary.existing.length} />
            </div>
            {(
              [
                ["Created", summary.created],
                ["Restored", summary.restored],
                ["Already existed", summary.existing],
              ] as const
            ).map(([label, rows]) =>
              rows.length > 0 ? (
                <p key={label} className="text-xs text-muted-foreground">
                  <span className="font-semibold text-foreground">{label}:</span>{" "}
                  {rows.map((row) => row.name).join(", ")}
                </p>
              ) : null,
            )}
            <DialogFooter>
              <Button type="button" onClick={() => close(false)}>
                Done
              </Button>
            </DialogFooter>
          </div>
        ) : (
          <div className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="lookup-import-text">{copy.many}</Label>
              <Textarea
                id="lookup-import-text"
                rows={6}
                value={text}
                onChange={(event) => setText(event.target.value)}
                placeholder={copy.importExample}
                className="rounded-lg bg-card"
              />
            </div>

            {preview.length > 0 && (
              <div className="space-y-2">
                <p className="text-xs text-muted-foreground" aria-live="polite">
                  {preview.length} name{preview.length === 1 ? "" : "s"} found · {changes} will
                  change the list
                </p>
                <ul className="max-h-56 divide-y divide-border overflow-y-auto rounded-lg border border-border">
                  {preview.map((row) => (
                    <li
                      key={row.name.toLowerCase()}
                      className="flex items-center justify-between gap-2 px-3 py-1.5 text-sm"
                    >
                      <span
                        className={cn(
                          "min-w-0 truncate",
                          row.status === "exists" && "text-muted-foreground",
                        )}
                      >
                        {row.name}
                      </span>
                      <Chip tone={PREVIEW_LABEL[row.status].tone}>
                        {PREVIEW_LABEL[row.status].text}
                      </Chip>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {(tooLong || tooMany) && (
              <p role="alert" className="text-sm font-medium text-destructive">
                {tooMany
                  ? `Import up to ${IMPORT_MAX} names at a time.`
                  : `Names can have at most ${LOOKUP_NAME_MAX_LENGTH} characters.`}
              </p>
            )}

            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => close(false)}>
                Cancel
              </Button>
              <Button
                type="button"
                onClick={() => void runImport()}
                disabled={importing || preview.length === 0 || tooLong || tooMany}
              >
                {importing
                  ? "Importing..."
                  : preview.length === 0
                    ? "Import"
                    : `Import ${preview.length} name${preview.length === 1 ? "" : "s"}`}
              </Button>
            </DialogFooter>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

function ImportCount({ label, count }: { label: string; count: number }) {
  return (
    <div className="rounded-lg bg-fill px-3 py-2">
      <p className="text-xs font-semibold text-muted-foreground">{label}</p>
      <p className="mt-1 text-xl font-bold tabular-nums">{count}</p>
    </div>
  );
}
