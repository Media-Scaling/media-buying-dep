import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useAccountManagers, useCurrentProfile } from "@/features/management/queries";
import { requireCapabilityAccess } from "@/features/management/authorization";
import { portfolioKeys } from "@/features/portfolio/query-keys";
import { invalidatePortfolioOverview } from "@/features/portfolio/queries";
import { activeClientStatuses, useClientStatuses } from "@/features/portfolio/client-statuses";
import { operationsKeys } from "@/features/operations";
import { useProductCatalog } from "@/features/catalog/queries";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { AmSelect } from "@/components/app/selects";
import { ProductSelect } from "@/components/app/product-select";
import { Textarea } from "@/components/ui/textarea";
import { CLIENT_PRIORITY, amDisplayName } from "@/lib/am";
import {
  DUPLICATE_CHANNEL_MESSAGE,
  clientIdentityError,
  findClientBySlackChannelId,
  normalizeSlackChannelId,
} from "@/lib/client-identity";

export const Route = createFileRoute("/_authenticated/clients/new")({
  head: () => ({
    meta: [
      { title: "Add client | Media Buying Hub" },
      {
        name: "description",
        content: "Register a new client and automatically generate the published checklist.",
      },
      { property: "og:title", content: "Add client | Media Buying Hub" },
      {
        property: "og:description",
        content: "Client registration with the current published checklist.",
      },
    ],
  }),
  beforeLoad: requireCapabilityAccess("portfolio.view"),
  component: NewClientPage,
});

const fields = [
  ["name", "Client name *"],
  ["email", "Email"],
  ["store_name", "Store name"],
  ["shopify_link", "Shopify link"],
  ["meta_bm_name", "Meta BM"],
  ["ad_account_id", "Ad account ID"],
  ["ad_account_name", "Ad account name"],
  ["pixel_id", "Pixel ID"],
  ["page_name", "Page (Facebook)"],
  ["slack_channel", "Slack channel name/link"],
  ["slack_channel_id", "Slack channel ID *"],
] as const;

function NewClientPage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { data: accountManagers } = useAccountManagers();
  const { data: profile } = useCurrentProfile();
  const { data: productCatalog } = useProductCatalog();
  const { data: clientStatuses } = useClientStatuses();
  const [values, setValues] = useState<Record<string, string>>({});
  const [statusId, setStatusId] = useState("");
  const [priority, setPriority] = useState("Medium");
  const [productId, setProductId] = useState("");
  const [dateJoined, setDateJoined] = useState("");
  const [notes, setNotes] = useState("");
  const [assignedAmId, setAssignedAmId] = useState("");
  const [defaultedAm, setDefaultedAm] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (defaultedAm || !profile) return;
    setAssignedAmId(profile.id);
    setDefaultedAm(true);
  }, [defaultedAm, profile]);

  useEffect(() => {
    if (statusId) return;
    const activeStatuses = activeClientStatuses(clientStatuses);
    const defaultStatus =
      activeStatuses.find((status) => status.is_default && status.legacy_status === "Start") ??
      activeStatuses[0];
    if (defaultStatus) setStatusId(defaultStatus.id);
  }, [clientStatuses, statusId]);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);

    if (!profile) {
      setError("Your profile is still loading. Please try again.");
      setSaving(false);
      return;
    }

    if (!productId) {
      setError("Select a registered product.");
      setSaving(false);
      return;
    }

    if (!statusId) {
      setError("Select a client status.");
      setSaving(false);
      return;
    }

    const slackChannelId = normalizeSlackChannelId(values["slack_channel_id"] ?? "");
    if (!slackChannelId) {
      setError("Slack channel ID is required.");
      setSaving(false);
      return;
    }

    try {
      const existing = await findClientBySlackChannelId(slackChannelId);
      if (existing) {
        setError(`${DUPLICATE_CHANNEL_MESSAGE} Existing client: ${existing.name}.`);
        setSaving(false);
        return;
      }
    } catch (validationError) {
      setError(`Couldn't validate the Slack channel ID: ${(validationError as Error).message}`);
      setSaving(false);
      return;
    }

    const payload: Record<string, unknown> = {
      status_id: statusId,
      priority,
      primary_product_id: productId,
      date_joined: dateJoined || null,
      notes: notes || null,
      assigned_am_id: profile.is_manager ? assignedAmId || null : profile.id,
    };
    for (const [key] of fields) payload[key] = values[key]?.trim() || null;
    payload["name"] = values["name"]?.trim();
    payload["slack_channel_id"] = slackChannelId;

    const { data, error: err } = await supabase
      .from("clients")
      .insert(payload as never)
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
    navigate({ to: "/clients/$clientId", params: { clientId: (data as { id: string }).id } });
  }

  return (
    <div className="space-y-5">
      <div>
        <Link to="/clients" className="text-xs text-muted-foreground hover:underline">
          ← Back to clients
        </Link>
        <h1 className="mt-1 text-xl font-semibold tracking-tight">Add client</h1>
        <p className="text-sm text-muted-foreground">
          The current published checklist is created automatically.
        </p>
      </div>

      <form onSubmit={onSubmit} className="space-y-5 rounded-lg border border-border bg-card p-5">
        <div className="grid gap-4 md:grid-cols-3">
          {fields.map(([key, label]) => (
            <div key={key} className="space-y-1.5">
              <Label htmlFor={key}>{label}</Label>
              <Input
                id={key}
                required={key === "name" || key === "slack_channel_id"}
                value={values[key] ?? ""}
                onChange={(e) => setValues((v) => ({ ...v, [key]: e.target.value }))}
                onBlur={
                  key === "slack_channel_id"
                    ? () =>
                        setValues((v) => ({
                          ...v,
                          slack_channel_id: normalizeSlackChannelId(v["slack_channel_id"] ?? ""),
                        }))
                    : undefined
                }
                placeholder={key === "slack_channel_id" ? "e.g. C012ABCDEF" : undefined}
                autoCapitalize={key === "slack_channel_id" ? "characters" : undefined}
                spellCheck={key === "slack_channel_id" ? false : undefined}
              />
            </div>
          ))}
          <div className="space-y-1.5">
            <Label htmlFor="status_id">Status *</Label>
            <select
              id="status_id"
              value={statusId}
              onChange={(event) => setStatusId(event.target.value)}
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
          <Field
            label="Priority"
            value={priority}
            onChange={setPriority}
            options={CLIENT_PRIORITY}
          />
          <ProductSelect
            value={productId}
            onChange={setProductId}
            products={productCatalog?.products ?? []}
            required
          />
          {profile?.is_manager ? (
            <AmSelect
              value={assignedAmId}
              onChange={setAssignedAmId}
              accountManagers={accountManagers ?? []}
            />
          ) : (
            <div className="space-y-1.5">
              <Label>Assigned AM</Label>
              <Input value={amDisplayName(profile)} disabled />
              <p className="text-xs text-muted-foreground">New clients are assigned to you.</p>
            </div>
          )}
          <div className="space-y-1.5">
            <Label htmlFor="date_joined">Date joined</Label>
            <Input
              id="date_joined"
              type="date"
              value={dateJoined}
              onChange={(e) => setDateJoined(e.target.value)}
            />
          </div>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="notes">Notes</Label>
          <Textarea id="notes" rows={4} value={notes} onChange={(e) => setNotes(e.target.value)} />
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

function Field({
  label,
  value,
  onChange,
  options,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  options: readonly string[];
}) {
  return (
    <div className="space-y-1.5">
      <Label>{label}</Label>
      <select
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="h-9 w-full rounded-md border border-input bg-background px-2 text-sm"
      >
        {options.map((o) => (
          <option key={o} value={o}>
            {o}
          </option>
        ))}
      </select>
    </div>
  );
}
