import { useEffect, useMemo, useState, type FormEvent } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { Archive, Plus, Tags } from "lucide-react";
import { toast } from "sonner";
import { Chip } from "@/components/app/chip";
import { SummaryCard } from "@/components/app/summary-card";
import { Button } from "@/components/ui/button";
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
import { Textarea } from "@/components/ui/textarea";
import {
  CLIENT_STATUS_BEHAVIORS,
  CLIENT_STATUS_COLORS,
  clientStatusKeys,
  clientStatusTone,
  type ClientStatusColor,
  type ClientStatusDefinition,
  useClientStatuses,
} from "@/features/portfolio/client-statuses";
import { portfolioKeys } from "@/features/portfolio/query-keys";
import { invalidatePortfolioOverview, useClientsData } from "@/features/portfolio/queries";
import { requireCapabilityAccess } from "@/features/management/authorization";
import { supabase } from "@/integrations/supabase/client";
import { runWrite } from "@/lib/db";
import type { ClientStatus } from "@/lib/am";

export const Route = createFileRoute("/_authenticated/client-statuses")({
  head: () => ({
    meta: [
      { title: "Client statuses | Media Buying Hub" },
      {
        name: "description",
        content: "Configure the statuses available across the client portfolio.",
      },
    ],
  }),
  beforeLoad: requireCapabilityAccess("process.manage"),
  component: ClientStatusesPage,
});

type StatusForm = {
  key: string;
  name: string;
  description: string;
  behavior: ClientStatus;
  color: ClientStatusColor;
  order: string;
};

const EMPTY_STATUS: StatusForm = {
  key: "",
  name: "",
  description: "",
  behavior: "Onboarding",
  color: "amber",
  order: "50",
};

function ClientStatusesPage() {
  const queryClient = useQueryClient();
  const statusesQuery = useClientStatuses();
  const clientsQuery = useClientsData();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const [createForm, setCreateForm] = useState<StatusForm>(EMPTY_STATUS);

  const statuses = useMemo(() => statusesQuery.data ?? [], [statusesQuery.data]);
  const selected = statuses.find((status) => status.id === selectedId) ?? statuses[0];
  const usageByStatus = useMemo(() => {
    const usage = new Map<string, number>();
    for (const { client } of clientsQuery.data ?? []) {
      if (!client.status_id) continue;
      usage.set(client.status_id, (usage.get(client.status_id) ?? 0) + 1);
    }
    return usage;
  }, [clientsQuery.data]);

  useEffect(() => {
    if (!selectedId && statuses[0]) setSelectedId(statuses[0].id);
    if (selectedId && statuses.length && !statuses.some((status) => status.id === selectedId)) {
      setSelectedId(statuses[0]?.id ?? null);
    }
  }, [selectedId, statuses]);

  async function refresh() {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: clientStatusKeys.all }),
      queryClient.invalidateQueries({ queryKey: portfolioKeys.clients() }),
      invalidatePortfolioOverview(queryClient),
    ]);
  }

  async function createStatus(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!validStatusForm(createForm)) return;

    setCreating(true);
    const { data, error } = await supabase
      .from("client_statuses")
      .insert(statusPayload(createForm))
      .select("id")
      .single();
    if (error) {
      toast.error("Couldn't create this status", { description: error.message });
    } else {
      toast.success("Client status created");
      setSelectedId(data.id);
      setCreateForm(EMPTY_STATUS);
      setCreateOpen(false);
      await refresh();
    }
    setCreating(false);
  }

  if (statusesQuery.isLoading) {
    return <p className="text-sm text-muted-foreground">Loading client statuses...</p>;
  }

  if (statusesQuery.error) {
    return (
      <div className="rounded-lg border border-destructive/30 bg-destructive-soft p-4 text-sm text-destructive">
        Couldn't load client statuses: {(statusesQuery.error as Error).message}
      </div>
    );
  }

  const activeCount = statuses.filter((status) => status.is_active).length;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight">Client statuses</h1>
          <p className="text-sm text-muted-foreground">
            Control the names, order and visual states used throughout the client portfolio.
          </p>
        </div>
        <Button type="button" size="sm" onClick={() => setCreateOpen(true)}>
          <Plus className="size-4" />
          Add status
        </Button>
      </div>

      <div className="grid gap-3 sm:grid-cols-3">
        <SummaryCard label="Active statuses" value={String(activeCount)} />
        <SummaryCard label="Archived statuses" value={String(statuses.length - activeCount)} />
        <SummaryCard
          label="Clients mapped"
          value={String((clientsQuery.data ?? []).filter(({ client }) => client.status_id).length)}
        />
      </div>

      {statuses.length === 0 ? (
        <div className="rounded-xl border border-dashed border-border bg-card px-6 py-12 text-center">
          <Tags className="mx-auto size-8 text-muted-foreground" />
          <h2 className="mt-3 text-base font-semibold">No client statuses configured</h2>
          <Button type="button" size="sm" className="mt-4" onClick={() => setCreateOpen(true)}>
            <Plus className="size-4" /> Add first status
          </Button>
        </div>
      ) : (
        <div className="grid items-start gap-4 xl:grid-cols-[300px_minmax(0,1fr)]">
          <aside className="overflow-hidden rounded-xl border border-border bg-card">
            <div className="border-b border-border px-4 py-3">
              <p className="text-xs font-semibold uppercase tracking-[0.06em] text-muted-foreground">
                Status catalog
              </p>
            </div>
            <div className="divide-y divide-border">
              {statuses.map((status) => (
                <button
                  key={status.id}
                  type="button"
                  onClick={() => setSelectedId(status.id)}
                  className={`w-full px-4 py-3 text-left transition-colors ${
                    status.id === selected?.id ? "bg-primary/8" : "hover:bg-muted/40"
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-semibold">{status.name}</p>
                      <p className="mt-0.5 truncate text-xs text-muted-foreground">
                        {usageByStatus.get(status.id) ?? 0} clients · order {status.display_order}
                      </p>
                    </div>
                    <Chip tone={catalogStateTone(status.is_active)}>
                      {status.is_active ? "Active" : "Archived"}
                    </Chip>
                  </div>
                </button>
              ))}
            </div>
          </aside>

          {selected && (
            <StatusEditor
              key={selected.id}
              status={selected}
              clientsUsing={usageByStatus.get(selected.id) ?? 0}
              onRefresh={refresh}
            />
          )}
        </div>
      )}

      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent className="sm:max-w-xl">
          <form onSubmit={createStatus} className="space-y-4">
            <DialogHeader>
              <DialogTitle>Add client status</DialogTitle>
              <DialogDescription>
                The operational behavior keeps automations stable while the displayed status stays
                fully configurable.
              </DialogDescription>
            </DialogHeader>
            <StatusFields prefix="create" value={createForm} onChange={setCreateForm} />
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setCreateOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={creating}>
                {creating ? "Creating..." : "Create status"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function StatusEditor({
  status,
  clientsUsing,
  onRefresh,
}: {
  status: ClientStatusDefinition;
  clientsUsing: number;
  onRefresh: () => Promise<void>;
}) {
  const [form, setForm] = useState<StatusForm>(() => statusToForm(status));
  const [saving, setSaving] = useState(false);
  const [archiving, setArchiving] = useState(false);

  useEffect(() => setForm(statusToForm(status)), [status]);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!validStatusForm(form)) return;
    if (
      clientsUsing > 0 &&
      form.behavior !== status.legacy_status &&
      !window.confirm(
        `Change the system behavior for ${clientsUsing} client${clientsUsing === 1 ? "" : "s"}? Dashboard and automation rules will update immediately.`,
      )
    ) {
      return;
    }
    setSaving(true);
    const ok = await runWrite(
      supabase.from("client_statuses").update(statusPayload(form)).eq("id", status.id),
      { error: "Couldn't save this status", success: "Client status saved" },
    );
    if (ok) await onRefresh();
    setSaving(false);
  }

  async function toggleArchive() {
    if (status.is_default) return;
    if (
      status.is_active &&
      !window.confirm(
        "Archive this status? Existing clients keep it, but it cannot be assigned again until restored.",
      )
    ) {
      return;
    }
    setArchiving(true);
    const ok = await runWrite(
      supabase.from("client_statuses").update({ is_active: !status.is_active }).eq("id", status.id),
      {
        error: `Couldn't ${status.is_active ? "archive" : "restore"} this status`,
        success: status.is_active ? "Client status archived" : "Client status restored",
      },
    );
    if (ok) await onRefresh();
    setArchiving(false);
  }

  return (
    <form onSubmit={save} className="space-y-5 rounded-xl border border-border bg-card p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-lg font-semibold">{status.name}</h2>
            <Chip tone={catalogStateTone(status.is_active)}>
              {status.is_active ? "Active" : "Archived"}
            </Chip>
            {status.is_default && <Chip>System default</Chip>}
          </div>
          <p className="mt-1 text-xs text-muted-foreground">
            Used by {clientsUsing} client{clientsUsing === 1 ? "" : "s"}.
          </p>
        </div>
        {!status.is_default && (
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={toggleArchive}
            disabled={archiving}
          >
            <Archive className="size-4" />
            {archiving ? "Saving..." : status.is_active ? "Archive" : "Restore"}
          </Button>
        )}
      </div>

      <StatusFields
        prefix="edit"
        value={form}
        onChange={setForm}
        behaviorLocked={status.is_default}
      />

      {clientsUsing > 0 && (
        <div className="rounded-lg bg-success-soft px-3 py-2 text-xs text-success">
          Renaming this status updates it automatically for all {clientsUsing} client
          {clientsUsing === 1 ? "" : "s"}. Their assignments and history stay unchanged.
          {!status.is_default &&
            " Changing the system behavior also updates their dashboard and automation rules."}
        </div>
      )}

      <Button type="submit" disabled={saving}>
        {saving ? "Saving..." : "Save status"}
      </Button>
    </form>
  );
}

function StatusFields({
  prefix,
  value,
  onChange,
  behaviorLocked = false,
}: {
  prefix: string;
  value: StatusForm;
  onChange: (value: StatusForm) => void;
  behaviorLocked?: boolean;
}) {
  const set = <K extends keyof StatusForm>(key: K, next: StatusForm[K]) =>
    onChange({ ...value, [key]: next });

  return (
    <div className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label htmlFor={`${prefix}-name`}>Display name *</Label>
          <Input
            id={`${prefix}-name`}
            value={value.name}
            onChange={(event) => set("name", event.target.value)}
            placeholder="e.g. Under resolution"
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor={`${prefix}-key`}>Status key *</Label>
          <Input
            id={`${prefix}-key`}
            value={value.key}
            onChange={(event) => set("key", normalizeKey(event.target.value))}
            placeholder="under_resolution"
            spellCheck={false}
          />
        </div>
      </div>
      <div className="space-y-1.5">
        <Label htmlFor={`${prefix}-description`}>Description</Label>
        <Textarea
          id={`${prefix}-description`}
          rows={2}
          value={value.description}
          onChange={(event) => set("description", event.target.value)}
          placeholder="When should the team use this status?"
        />
      </div>
      <div className="grid gap-4 sm:grid-cols-3">
        <div className="space-y-1.5">
          <Label htmlFor={`${prefix}-behavior`}>System behavior *</Label>
          {behaviorLocked ? (
            <div
              id={`${prefix}-behavior`}
              className="flex h-9 items-center rounded-md border border-border bg-muted/50 px-3 text-sm text-muted-foreground"
            >
              {CLIENT_STATUS_BEHAVIORS.find((behavior) => behavior.value === value.behavior)
                ?.label ?? value.behavior}
            </div>
          ) : (
            <select
              id={`${prefix}-behavior`}
              value={value.behavior}
              onChange={(event) => set("behavior", event.target.value as ClientStatus)}
              className="h-9 w-full rounded-md border border-input bg-background px-2 text-sm"
            >
              {CLIENT_STATUS_BEHAVIORS.map((behavior) => (
                <option key={behavior.value} value={behavior.value}>
                  {behavior.label}
                </option>
              ))}
            </select>
          )}
          <p className="text-xs text-muted-foreground">
            {behaviorLocked
              ? "System-default behavior is protected. Its display name remains editable."
              : "Controls calculations and automation; it is not shown as the client status."}
          </p>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor={`${prefix}-color`}>Color</Label>
          <select
            id={`${prefix}-color`}
            value={value.color}
            onChange={(event) => set("color", event.target.value as ClientStatusColor)}
            className="h-9 w-full rounded-md border border-input bg-background px-2 text-sm"
          >
            {CLIENT_STATUS_COLORS.map((color) => (
              <option key={color.value} value={color.value}>
                {color.label}
              </option>
            ))}
          </select>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor={`${prefix}-order`}>Display order</Label>
          <Input
            id={`${prefix}-order`}
            type="number"
            min="0"
            value={value.order}
            onChange={(event) => set("order", event.target.value)}
          />
        </div>
      </div>
      <div className="flex items-center gap-2 text-xs text-muted-foreground">
        Preview: <Chip tone={clientStatusTone(value.color)}>{value.name || "Status"}</Chip>
      </div>
    </div>
  );
}

function normalizeKey(value: string) {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
}

function statusToForm(status: ClientStatusDefinition): StatusForm {
  return {
    key: status.key,
    name: status.name,
    description: status.description,
    behavior: status.legacy_status,
    color: status.color as ClientStatusColor,
    order: String(status.display_order),
  };
}

function statusPayload(form: StatusForm) {
  return {
    key: normalizeKey(form.key),
    name: form.name.trim(),
    description: form.description.trim(),
    legacy_status: form.behavior,
    color: form.color,
    display_order: Number(form.order) || 0,
  };
}

function validStatusForm(form: StatusForm) {
  if (!form.name.trim() || !normalizeKey(form.key)) {
    toast.error("Status name and key are required");
    return false;
  }
  return true;
}

/** Catalog state badge only: green when the status can be assigned, gray when archived. */
function catalogStateTone(isActive: boolean) {
  return isActive ? "bg-success-soft text-success" : "bg-muted text-muted-foreground";
}
