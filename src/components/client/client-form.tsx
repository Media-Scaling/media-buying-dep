import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { runWrite } from "@/lib/db";
import { useAccountManagers, useCurrentProfile } from "@/features/management/queries";
import { portfolioKeys } from "@/features/portfolio/query-keys";
import { invalidatePortfolioOverview, useClientsData } from "@/features/portfolio/queries";
import {
  activeClientStatuses,
  clientStatusFor,
  useClientStatuses,
} from "@/features/portfolio/client-statuses";
import { clientPayloadFromForm, clientToFormValues } from "@/features/portfolio/client-fields";
import { Button } from "@/components/ui/button";
import { ClientFieldsSections } from "@/components/client/client-fields-sections";
import { type Client, amDisplayName, distinctClientPartners } from "@/lib/am";
import { formatDateTime } from "@/lib/format";
import {
  DUPLICATE_CLIENT_MESSAGE,
  clientIdentityError,
  findClientByIdentity,
} from "@/lib/client-identity";
import { toast } from "sonner";
import { cn } from "@/lib/utils";

function sameValues(a: Record<string, string>, b: Record<string, string>) {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  for (const key of keys) if ((a[key] ?? "") !== (b[key] ?? "")) return false;
  return true;
}

/** Client Summary: every field, editable in place, saved together. */
export function ClientForm({ client }: { client: Client }) {
  const queryClient = useQueryClient();
  const { data: accountManagers } = useAccountManagers();
  const { data: profile } = useCurrentProfile();
  const { data: clientStatuses } = useClientStatuses();
  const { data: clientsData } = useClientsData();
  const clientPartnerSuggestions = useMemo(
    () => distinctClientPartners((clientsData ?? []).map(({ client }) => client.client_partner)),
    [clientsData],
  );
  const statusOptions = useMemo(() => {
    const active = activeClientStatuses(clientStatuses);
    const current = clientStatusFor(clientStatuses, client.status_id, client.status);
    return current && !current.is_active ? [current, ...active] : active;
  }, [client.status, client.status_id, clientStatuses]);
  const currentStatusId = clientStatusFor(clientStatuses, client.status_id, client.status)?.id;

  const initial = useMemo(
    () => clientToFormValues(client, currentStatusId ?? client.status_id),
    [client, currentStatusId],
  );
  const [form, setForm] = useState<Record<string, string>>(initial);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setForm(initial);
  }, [initial]);

  const dirty = !sameValues(form, initial);

  async function save(event: React.FormEvent) {
    event.preventDefault();
    if (!dirty) return;
    setSaving(true);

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
      success: "Client saved",
    });
    if (ok) {
      await queryClient.invalidateQueries({ queryKey: portfolioKeys.client(client.id) });
      await queryClient.invalidateQueries({ queryKey: portfolioKeys.clients() });
      await queryClient.invalidateQueries({ queryKey: portfolioKeys.assignmentHistory(client.id) });
      await invalidatePortfolioOverview(queryClient);
    }
    setSaving(false);
  }

  return (
    <form onSubmit={save} className="overflow-hidden rounded-xl border border-border bg-card">
      <ClientFieldsSections
        values={form}
        onChange={(key, value) => setForm((current) => ({ ...current, [key]: value }))}
        statusOptions={statusOptions}
        accountManagers={accountManagers ?? []}
        clientPartnerSuggestions={clientPartnerSuggestions}
        canAssignOwner={Boolean(profile?.is_manager)}
        ownerLockedName={amDisplayName(
          (accountManagers ?? []).find((am) => am.id === client.assigned_am_id) ?? null,
        )}
        ownerLockedHint="Only a manager can change the owner."
      />

      <div
        className={cn(
          "sticky bottom-0 flex flex-wrap items-center gap-3 border-t border-border px-[18px] py-3 backdrop-blur sm:px-5",
          dirty ? "bg-primary-soft/90" : "bg-sunk/90",
        )}
      >
        <p className="mr-auto text-xs text-muted-foreground" role="status">
          {dirty ? (
            <span className="font-semibold text-primary">Unsaved changes</span>
          ) : (
            <>Last update {formatDateTime(client.last_update)}</>
          )}
        </p>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          disabled={!dirty || saving}
          onClick={() => setForm(initial)}
        >
          Discard
        </Button>
        <Button type="submit" variant="cta" size="sm" disabled={!dirty || saving}>
          {saving ? "Saving..." : "Save changes"}
        </Button>
      </div>
    </form>
  );
}
