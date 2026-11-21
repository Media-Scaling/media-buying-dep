import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { runWrite } from "@/lib/db";
import { useAccountManagers, useCurrentProfile } from "@/features/management/queries";
import { portfolioKeys } from "@/features/portfolio/query-keys";
import { invalidatePortfolioOverview } from "@/features/portfolio/queries";
import {
  activeClientStatuses,
  clientStatusFor,
  useClientStatuses,
} from "@/features/portfolio/client-statuses";
import {
  CLIENT_AMOUNT_FIELDS,
  CLIENT_ENUM_FIELDS,
  CLIENT_LONG_TEXT_FIELDS,
  CLIENT_PHASES,
  CLIENT_TEXT_FIELDS,
  clientPayloadFromForm,
  clientToFormValues,
} from "@/features/portfolio/client-fields";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { AmSelect, LabeledSelect } from "@/components/app/selects";
import { type Client, amDisplayName } from "@/lib/am";
import {
  DUPLICATE_CLIENT_MESSAGE,
  clientIdentityError,
  findClientByIdentity,
} from "@/lib/client-identity";
import { toast } from "sonner";

/** Client settings. Functional baseline; layout and copy are for the front-end pass. */
export function ClientForm({ client, onClose }: { client: Client; onClose: () => void }) {
  const queryClient = useQueryClient();
  const { data: accountManagers } = useAccountManagers();
  const { data: profile } = useCurrentProfile();
  const { data: clientStatuses } = useClientStatuses();
  const [form, setForm] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const statusOptions = useMemo(() => {
    const active = activeClientStatuses(clientStatuses);
    const current = clientStatusFor(clientStatuses, client.status_id, client.status);
    return current && !current.is_active ? [current, ...active] : active;
  }, [client.status, client.status_id, clientStatuses]);
  const currentStatusId = clientStatusFor(clientStatuses, client.status_id, client.status)?.id;

  useEffect(() => {
    setForm(clientToFormValues(client, currentStatusId ?? client.status_id));
  }, [client, currentStatusId]);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setSaved(false);

    const name = form["name"]?.trim() || client.name;
    const business = form["business"]?.trim() || null;
    try {
      const existing = await findClientByIdentity(name, business, client.id);
      if (existing) {
        toast.error(DUPLICATE_CLIENT_MESSAGE);
        setSaving(false);
        return;
      }
    } catch (validationError) {
      toast.error("Couldn't check for duplicates", {
        description: (validationError as Error).message,
      });
      setSaving(false);
      return;
    }

    const payload = clientPayloadFromForm(form);
    payload.name = name;
    if (profile?.is_manager) payload.assigned_am_id = form["assigned_am_id"] || null;
    const ok = await runWrite(supabase.from("clients").update(payload).eq("id", client.id), {
      error: (writeError) => clientIdentityError(writeError, "Couldn't save this client"),
    });
    if (!ok) {
      setSaving(false);
      return;
    }
    await queryClient.invalidateQueries({ queryKey: portfolioKeys.client(client.id) });
    await queryClient.invalidateQueries({ queryKey: portfolioKeys.clients() });
    await queryClient.invalidateQueries({ queryKey: portfolioKeys.assignmentHistory(client.id) });
    await invalidatePortfolioOverview(queryClient);
    setSaving(false);
    setSaved(true);
  }

  const set = (k: string) => (v: string) => {
    setForm((f) => ({ ...f, [k]: v }));
    setSaved(false);
  };

  return (
    <form onSubmit={save} className="overflow-hidden rounded-xl border border-border bg-card">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-border px-5 py-4">
        <div>
          <h2 className="text-base font-semibold">Client settings</h2>
          <p className="mt-1 text-xs text-muted-foreground">
            Identity, Client Partner, offer, stage and account references.
          </p>
        </div>
        <Button type="button" variant="outline" size="sm" onClick={onClose}>
          Back to overview
        </Button>
      </div>

      <div className="space-y-6 p-5">
        <section className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {CLIENT_TEXT_FIELDS.map(([key, label]) => (
            <div key={key} className="space-y-1.5">
              <Label htmlFor={key}>{label}</Label>
              <Input
                id={key}
                value={form[key] ?? ""}
                onChange={(event) => set(key)(event.target.value)}
                required={key === "name"}
              />
            </div>
          ))}
          {CLIENT_AMOUNT_FIELDS.map(([key, label]) => (
            <div key={key} className="space-y-1.5">
              <Label htmlFor={key}>{label}</Label>
              <Input
                id={key}
                inputMode="decimal"
                value={form[key] ?? ""}
                onChange={(event) => set(key)(event.target.value)}
              />
            </div>
          ))}
        </section>

        <section className="grid gap-4 border-t border-border pt-6 md:grid-cols-2 xl:grid-cols-4">
          <div className="space-y-1.5">
            <Label htmlFor="status_id">Status</Label>
            <select
              id="status_id"
              value={form["status_id"] ?? ""}
              onChange={(event) => set("status_id")(event.target.value)}
              required
              className="h-9 w-full rounded-md border border-input bg-background px-2 text-sm"
            >
              <option value="" disabled>
                Select status
              </option>
              {statusOptions.map((status) => (
                <option key={status.id} value={status.id}>
                  {status.name}
                  {status.is_active ? "" : " (archived)"}
                </option>
              ))}
            </select>
          </div>
          <LabeledSelect
            label="Phase"
            value={form["phase"] ?? "Onboarding"}
            onChange={set("phase")}
            options={CLIENT_PHASES}
          />
          {CLIENT_ENUM_FIELDS.map(([key, label, options]) => (
            <LabeledSelect
              key={key}
              label={label}
              value={form[key] ?? ""}
              onChange={set(key)}
              options={options}
              emptyLabel="—"
            />
          ))}
          {profile?.is_manager ? (
            <AmSelect
              value={form["assigned_am_id"] ?? ""}
              onChange={set("assigned_am_id")}
              accountManagers={accountManagers ?? []}
            />
          ) : (
            <div className="space-y-1.5">
              <Label>Client Partner</Label>
              <Input
                value={amDisplayName(
                  (accountManagers ?? []).find((am) => am.id === client.assigned_am_id) ?? profile,
                )}
                disabled
              />
              <p className="text-xs text-muted-foreground">Only a manager can reassign clients.</p>
            </div>
          )}
        </section>

        <section className="grid gap-4 border-t border-border pt-6 md:grid-cols-2">
          {CLIENT_LONG_TEXT_FIELDS.map(([key, label]) => (
            <div key={key} className="space-y-1.5">
              <Label htmlFor={key}>{label}</Label>
              <Textarea
                id={key}
                rows={3}
                value={form[key] ?? ""}
                onChange={(event) => set(key)(event.target.value)}
              />
            </div>
          ))}
        </section>
      </div>

      <div className="flex flex-wrap items-center gap-3 border-t border-border bg-muted/20 px-5 py-4">
        <Button type="submit" disabled={saving}>
          {saving ? "Saving..." : "Save client"}
        </Button>
        <Button type="button" variant="ghost" onClick={onClose} disabled={saving}>
          Cancel
        </Button>
        {saved && <span className="text-xs text-success">Client saved.</span>}
      </div>
    </form>
  );
}
