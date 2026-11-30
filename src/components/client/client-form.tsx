import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { runWrite } from "@/lib/db";
import { useAccountManagers, useCanWrite, useCurrentProfile } from "@/features/management/queries";
import { invalidateAfterWrite } from "@/features/data-sync";
import {
  activeClientStatuses,
  clientStatusFor,
  useClientStatuses,
} from "@/features/portfolio/client-statuses";
import { clientPayloadFromForm, clientToFormValues } from "@/features/portfolio/client-fields";
import { Button } from "@/components/ui/button";
import { ClientFieldsSections } from "@/components/client/client-fields-sections";
import { useClientLookupOptions } from "@/components/client/use-client-lookup-options";
import { type Client, amDisplayName } from "@/lib/am";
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
  const canWrite = useCanWrite();
  const { data: clientStatuses } = useClientStatuses();
  const lookupFields = useClientLookupOptions({
    clientPartnerId: client.client_partner_id,
    clientPartnerName: client.client_partner,
    nicheId: client.niche_id,
    closeModelId: client.close_model_id,
    closeModelName: client.close_model_name,
    crmId: client.crm_id,
    crmName: client.crm_name,
  });
  const statusOptions = useMemo(() => {
    const active = activeClientStatuses(clientStatuses);
    const current = clientStatusFor(clientStatuses, client.status_id);
    return current && !current.is_active ? [current, ...active] : active;
  }, [client.status_id, clientStatuses]);
  const currentStatusId = clientStatusFor(clientStatuses, client.status_id)?.id;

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
    if (!dirty || !canWrite) return;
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
      await invalidateAfterWrite(queryClient, "clients");
    }
    setSaving(false);
  }

  return (
    <form onSubmit={save} className="overflow-hidden rounded-xl bg-card shadow-card">
      {/* Viewer: every field shown, none editable. */}
      <fieldset disabled={!canWrite} className="contents">
        <ClientFieldsSections
          values={form}
          onChange={(key, value) => setForm((current) => ({ ...current, [key]: value }))}
          statusOptions={statusOptions}
          accountManagers={accountManagers ?? []}
          clientPartnerField={lookupFields.clientPartner}
          nicheField={lookupFields.niche}
          closeModelField={lookupFields.closeModel}
          crmField={lookupFields.crm}
          canAssignOwner={Boolean(profile?.is_manager)}
          ownerLockedName={amDisplayName(
            (accountManagers ?? []).find((am) => am.id === client.assigned_am_id) ?? null,
          )}
          ownerLockedHint="Only a manager can change the owner."
        />
      </fieldset>

      {canWrite ? (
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
      ) : (
        <p className="border-t border-border bg-sunk/90 px-[18px] py-3 text-xs text-muted-foreground sm:px-5">
          Read-only access · Last update {formatDateTime(client.last_update)}
        </p>
      )}
    </form>
  );
}
