import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useAccountManagers, useCurrentProfile } from "@/features/management/queries";
import { requireCapabilityAccess } from "@/features/management/authorization";
import { portfolioKeys } from "@/features/portfolio/query-keys";
import { invalidatePortfolioOverview } from "@/features/portfolio/queries";
import { activeClientStatuses, useClientStatuses } from "@/features/portfolio/client-statuses";
import {
  CLIENT_AMOUNT_FIELDS,
  CLIENT_ENUM_FIELDS,
  CLIENT_LONG_TEXT_FIELDS,
  CLIENT_PHASES,
  CLIENT_TEXT_FIELDS,
  clientPayloadFromForm,
} from "@/features/portfolio/client-fields";
import { operationsKeys } from "@/features/operations";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { AmSelect, LabeledSelect } from "@/components/app/selects";
import { Textarea } from "@/components/ui/textarea";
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
  beforeLoad: requireCapabilityAccess("portfolio.view"),
  component: NewClientPage,
});

/** Functional baseline; layout and copy are for the front-end pass. */
function NewClientPage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { data: accountManagers } = useAccountManagers();
  const { data: profile } = useCurrentProfile();
  const { data: clientStatuses } = useClientStatuses();
  const [values, setValues] = useState<Record<string, string>>({ phase: "Onboarding" });
  const [assignedAmId, setAssignedAmId] = useState("");
  const [defaultedAm, setDefaultedAm] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const set = (key: string) => (value: string) => setValues((v) => ({ ...v, [key]: value }));

  useEffect(() => {
    if (defaultedAm || !profile) return;
    setAssignedAmId(profile.id);
    setDefaultedAm(true);
  }, [defaultedAm, profile]);

  useEffect(() => {
    if (values["status_id"]) return;
    const activeStatuses = activeClientStatuses(clientStatuses);
    const defaultStatus =
      activeStatuses.find((status) => status.is_default && status.behavior === "Onboarding") ??
      activeStatuses[0];
    if (defaultStatus) setValues((v) => ({ ...v, status_id: defaultStatus.id }));
  }, [clientStatuses, values]);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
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
      assigned_am_id: profile.is_manager ? assignedAmId || null : profile.id,
    };

    const { data, error: err } = await supabase
      .from("clients")
      .insert(payload)
      .select("id")
      .single();
    setSaving(false);
    if (err) {
      setError(clientIdentityError(err, err.message));
      return;
    }
    await queryClient.invalidateQueries({ queryKey: portfolioKeys.clients() });
    await queryClient.invalidateQueries({ queryKey: operationsKeys.setupSummary() });
    await queryClient.invalidateQueries({ queryKey: operationsKeys.testSlotSummary() });
    await invalidatePortfolioOverview(queryClient);
    navigate({ to: "/clients/$clientId", params: { clientId: data.id } });
  }

  return (
    <div className="space-y-5">
      <div>
        <Link to="/clients" className="text-xs text-muted-foreground hover:underline">
          ← Back to clients
        </Link>
        <h1 className="mt-1 text-xl font-semibold tracking-tight">Add client</h1>
        <p className="text-sm text-muted-foreground">
          The 9 assets (intro deck to ad account) are created automatically.
        </p>
      </div>

      <form onSubmit={onSubmit} className="space-y-5 rounded-lg border border-border bg-card p-5">
        <div className="grid gap-4 md:grid-cols-3">
          {CLIENT_TEXT_FIELDS.map(([key, label]) => (
            <div key={key} className="space-y-1.5">
              <Label htmlFor={key}>{key === "name" ? `${label} *` : label}</Label>
              <Input
                id={key}
                required={key === "name"}
                value={values[key] ?? ""}
                onChange={(e) => set(key)(e.target.value)}
              />
            </div>
          ))}
          {CLIENT_AMOUNT_FIELDS.map(([key, label]) => (
            <div key={key} className="space-y-1.5">
              <Label htmlFor={key}>{label}</Label>
              <Input
                id={key}
                inputMode="decimal"
                value={values[key] ?? ""}
                onChange={(e) => set(key)(e.target.value)}
              />
            </div>
          ))}
          <div className="space-y-1.5">
            <Label htmlFor="status_id">Status *</Label>
            <select
              id="status_id"
              value={values["status_id"] ?? ""}
              onChange={(event) => set("status_id")(event.target.value)}
              required
              className="h-9 w-full rounded-md border border-input bg-background px-2 text-sm"
            >
              <option value="" disabled>
                Select status
              </option>
              {activeClientStatuses(clientStatuses).map((status) => (
                <option key={status.id} value={status.id}>
                  {status.name}
                </option>
              ))}
            </select>
          </div>
          <LabeledSelect
            label="Phase"
            value={values["phase"] ?? "Onboarding"}
            onChange={set("phase")}
            options={CLIENT_PHASES}
          />
          {CLIENT_ENUM_FIELDS.map(([key, label, options]) => (
            <LabeledSelect
              key={key}
              label={label}
              value={values[key] ?? ""}
              onChange={set(key)}
              options={options}
              emptyLabel="—"
            />
          ))}
          {profile?.is_manager ? (
            <AmSelect
              value={assignedAmId}
              onChange={setAssignedAmId}
              accountManagers={accountManagers ?? []}
            />
          ) : (
            <div className="space-y-1.5">
              <Label>Client Partner</Label>
              <Input value={amDisplayName(profile)} disabled />
              <p className="text-xs text-muted-foreground">New clients are assigned to you.</p>
            </div>
          )}
        </div>
        <div className="grid gap-4 md:grid-cols-2">
          {CLIENT_LONG_TEXT_FIELDS.map(([key, label]) => (
            <div key={key} className="space-y-1.5">
              <Label htmlFor={key}>{label}</Label>
              <Textarea
                id={key}
                rows={3}
                value={values[key] ?? ""}
                onChange={(e) => set(key)(e.target.value)}
              />
            </div>
          ))}
        </div>
        {error && <p className="text-sm text-destructive">{error}</p>}
        <div className="flex gap-2">
          <Button type="submit" disabled={saving}>
            {saving ? "Saving..." : "Create client"}
          </Button>
          <Button type="button" variant="outline" asChild>
            <Link to="/clients">Cancel</Link>
          </Button>
        </div>
      </form>
    </div>
  );
}
