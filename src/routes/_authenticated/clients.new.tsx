import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { ArrowLeft } from "lucide-react";
import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useAccountManagers, useCurrentProfile } from "@/features/management/queries";
import { requireCapabilityAccess } from "@/features/management/authorization";
import { canAccess, canWrite } from "@/features/management/access-control";
import { portfolioKeys } from "@/features/portfolio/query-keys";
import { invalidateAfterWrite } from "@/features/data-sync";
import { activeClientStatuses, useClientStatuses } from "@/features/portfolio/client-statuses";
import { clientPayloadFromForm } from "@/features/portfolio/client-fields";
import { operationsKeys } from "@/features/operations";
import { Button } from "@/components/ui/button";
import { PageHeader } from "@/components/app/page-band";
import { ClientFieldsSections } from "@/components/client/client-fields-sections";
import { useClientLookupOptions } from "@/components/client/use-client-lookup-options";
import { amDisplayName } from "@/lib/am";
import {
  DUPLICATE_CLIENT_MESSAGE,
  clientIdentityError,
  findClientByIdentity,
} from "@/lib/client-identity";

export const Route = createFileRoute("/_authenticated/clients/new")({
  head: () => ({
    meta: [
      { title: "Add client | Media Buying Hub" },
      {
        name: "description",
        content: "Register a new client. The 9-asset checklist is created automatically.",
      },
      { property: "og:title", content: "Add client | Media Buying Hub" },
      { property: "og:description", content: "Client registration." },
    ],
  }),
  beforeLoad: requireCapabilityAccess("portfolio.view", { write: true }),
  component: NewClientPage,
});

function NewClientPage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { data: accountManagers } = useAccountManagers();
  const { data: profile } = useCurrentProfile();
  const { data: clientStatuses } = useClientStatuses();
  const lookupFields = useClientLookupOptions();
  // Same rule as the Clients list: writers with import access get the CSV import.
  const canImport = canWrite(profile?.role) && canAccess(profile?.role, "portfolio.import");
  const [values, setValues] = useState<Record<string, string>>({ phase: "Onboarding" });
  const [defaultedCp, setDefaultedCp] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  // A manager picks the internal owner; anyone else creating a client owns it.
  useEffect(() => {
    if (defaultedCp || !profile) return;
    if (!profile.is_manager) setValues((v) => ({ ...v, assigned_am_id: profile.id }));
    setDefaultedCp(true);
  }, [defaultedCp, profile]);

  useEffect(() => {
    if (values["status_id"]) return;
    const activeStatuses = activeClientStatuses(clientStatuses);
    const defaultStatus =
      activeStatuses.find((status) => status.is_default && status.behavior === "Onboarding") ??
      activeStatuses[0];
    if (defaultStatus) setValues((v) => ({ ...v, status_id: defaultStatus.id }));
  }, [clientStatuses, values]);

  async function onSubmit(event: React.FormEvent) {
    event.preventDefault();
    setSaving(true);
    setError(null);

    if (!profile) {
      setError("Your profile is still loading. Please try again.");
      setSaving(false);
      return;
    }
    const name = values["name"]?.trim() ?? "";
    const statusId = values["status_id"] ?? "";
    if (!name || !statusId) {
      setError("Client name and status are required.");
      setSaving(false);
      return;
    }

    try {
      const existing = await findClientByIdentity(name, values["business"]?.trim() || null);
      if (existing) {
        setError(DUPLICATE_CLIENT_MESSAGE);
        setSaving(false);
        return;
      }
    } catch (validationError) {
      setError(`Couldn't check for duplicates: ${(validationError as Error).message}`);
      setSaving(false);
      return;
    }

    const payload = {
      ...clientPayloadFromForm(values),
      name,
      status_id: statusId,
      assigned_am_id: profile.is_manager ? values["assigned_am_id"] || null : profile.id,
    };

    const { data, error: insertError } = await supabase
      .from("clients")
      .insert(payload)
      .select("id")
      .single();
    setSaving(false);
    if (insertError) {
      setError(clientIdentityError(insertError, insertError.message));
      return;
    }
    await invalidateAfterWrite(queryClient, "clients");
    navigate({ to: "/clients/$clientId", params: { clientId: data.id } });
  }

  return (
    <div className="mx-auto max-w-5xl space-y-5">
      <Link
        to="/clients"
        className="inline-flex items-center gap-1.5 text-xs font-semibold text-muted-foreground transition-colors hover:text-foreground"
      >
        <ArrowLeft className="h-3.5 w-3.5" /> Clients
      </Link>
      <PageHeader
        title="Add client"
        description="Only the name and status are required. The 9 assets, from intro deck to ad account, are created automatically."
        actions={
          canImport ? (
            <Button asChild variant="secondary">
              <Link to="/clients/import">Import CSV</Link>
            </Button>
          ) : undefined
        }
      />

      <form onSubmit={onSubmit} className="overflow-hidden rounded-xl bg-card shadow-card">
        <ClientFieldsSections
          values={values}
          onChange={(key, value) => setValues((current) => ({ ...current, [key]: value }))}
          statusOptions={activeClientStatuses(clientStatuses)}
          accountManagers={accountManagers ?? []}
          clientPartnerField={lookupFields.clientPartner}
          nicheField={lookupFields.niche}
          closeModelField={lookupFields.closeModel}
          crmField={lookupFields.crm}
          canAssignOwner={Boolean(profile?.is_manager)}
          ownerLockedName={amDisplayName(profile)}
          ownerLockedHint="New clients you create are owned by you."
        />
        <div className="flex flex-wrap items-center gap-3 border-t border-border bg-sunk px-[18px] py-3 sm:px-5">
          {error ? (
            <p role="alert" className="mr-auto text-sm font-medium text-destructive">
              {error}
            </p>
          ) : (
            <p className="mr-auto text-xs text-muted-foreground">* required</p>
          )}
          <Button type="button" variant="ghost" asChild>
            <Link to="/clients">Cancel</Link>
          </Button>
          <Button type="submit" variant="cta" disabled={saving}>
            {saving ? "Creating..." : "Create client"}
          </Button>
        </div>
      </form>
    </div>
  );
}
