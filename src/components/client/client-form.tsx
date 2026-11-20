import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { runWrite } from "@/lib/db";
import { useAccountManagers, useCurrentProfile } from "@/features/management/queries";
import { useProductCatalog } from "@/features/catalog/queries";
import { catalogKeys } from "@/features/catalog/query-keys";
import { portfolioKeys } from "@/features/portfolio/query-keys";
import { invalidatePortfolioOverview } from "@/features/portfolio/queries";
import {
  activeClientStatuses,
  clientStatusFor,
  useClientStatuses,
} from "@/features/portfolio/client-statuses";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { AmSelect, LabeledSelect } from "@/components/app/selects";
import { ProductSelect } from "@/components/app/product-select";
import { CLIENT_PRIORITY, Client, amDisplayName } from "@/lib/am";
import {
  DUPLICATE_CHANNEL_MESSAGE,
  clientIdentityError,
  findClientBySlackChannelId,
  normalizeSlackChannelId,
} from "@/lib/client-identity";
import { toast } from "sonner";

const identityFields = [
  ["name", "Client name"],
  ["email", "Email"],
  ["store_name", "Store name"],
] as const;

const connectionFields = [
  ["shopify_link", "Shopify link"],
  ["meta_bm_name", "Meta BM"],
  ["ad_account_id", "Ad account ID"],
  ["ad_account_name", "Ad account name"],
  ["pixel_id", "Pixel ID"],
  ["page_name", "Page (Facebook)"],
  ["slack_channel", "Slack channel name/link"],
  ["slack_channel_id", "Slack channel ID"],
] as const;

const textFields = [...identityFields, ...connectionFields] as const;

export function ClientForm({ client, onClose }: { client: Client; onClose: () => void }) {
  const queryClient = useQueryClient();
  const { data: accountManagers } = useAccountManagers();
  const { data: profile } = useCurrentProfile();
  const { data: productCatalog } = useProductCatalog();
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
    const next: Record<string, string> = {
      status_id: currentStatusId ?? client.status_id ?? "",
      priority: client.priority,
      primary_product_id: client.primary_product_id ?? "",
      date_joined: client.date_joined ?? "",
      notes: client.notes ?? "",
      assigned_am_id: client.assigned_am_id ?? "",
    };
    for (const [key] of textFields) next[key] = (client[key] as string | null) ?? "";
    setForm(next);
  }, [client, currentStatusId]);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setSaved(false);

    const slackChannelId = normalizeSlackChannelId(form["slack_channel_id"] ?? "");
    if (slackChannelId) {
      try {
        const existing = await findClientBySlackChannelId(slackChannelId, client.id);
        if (existing) {
          toast.error(DUPLICATE_CHANNEL_MESSAGE, {
            description: `Existing client: ${existing.name}.`,
          });
          setSaving(false);
          return;
        }
      } catch (validationError) {
        toast.error("Couldn't validate the Slack channel ID", {
          description: (validationError as Error).message,
        });
        setSaving(false);
        return;
      }
    }

    const payload: Record<string, unknown> = {
      status_id: form["status_id"],
      priority: form["priority"],
      date_joined: form["date_joined"] || null,
      notes: form["notes"] || null,
    };
    for (const [key] of textFields) payload[key] = form[key]?.trim() || null;
    if (profile?.is_manager) payload["assigned_am_id"] = form["assigned_am_id"] || null;
    if (profile?.is_manager) payload["primary_product_id"] = form["primary_product_id"] || null;
    payload["name"] = form["name"]?.trim() || client.name;
    payload["slack_channel_id"] = slackChannelId || null;
    const ok = await runWrite(
      supabase
        .from("clients")
        .update(payload as never)
        .eq("id", client.id),
      {
        error: (writeError) => clientIdentityError(writeError, "Couldn't save this client"),
      },
    );
    if (!ok) {
      setSaving(false);
      return;
    }
    await queryClient.invalidateQueries({ queryKey: portfolioKeys.client(client.id) });
    await queryClient.invalidateQueries({ queryKey: portfolioKeys.clients() });
    await queryClient.invalidateQueries({ queryKey: portfolioKeys.assignmentHistory(client.id) });
    // A new Primary product is assigned automatically on the Products tab.
    await queryClient.invalidateQueries({ queryKey: catalogKeys.clientProducts(client.id) });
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
          <h2 className="text-base font-semibold">Account settings</h2>
          <p className="mt-1 text-xs text-muted-foreground">
            Maintain identity, ownership and connected account references.
          </p>
        </div>
        <Button type="button" variant="outline" size="sm" onClick={onClose}>
          Back to overview
        </Button>
      </div>

      <div className="space-y-6 p-5">
        <section className="space-y-3">
          <div>
            <h3 className="text-sm font-semibold">Identity</h3>
            <p className="mt-0.5 text-xs text-muted-foreground">
              Client and storefront information used across the workspace.
            </p>
          </div>
          <div className="grid gap-4 md:grid-cols-3">
            {identityFields.map(([key, label]) => (
              <div key={key} className="space-y-1.5">
                <Label htmlFor={key}>{label}</Label>
                <Input
                  id={key}
                  value={form[key] ?? ""}
                  onChange={(event) => set(key)(event.target.value)}
                />
              </div>
            ))}
            <div className="space-y-1.5">
              <Label htmlFor="date_joined">Date joined</Label>
              <Input
                id="date_joined"
                type="date"
                value={form["date_joined"] ?? ""}
                onChange={(event) => set("date_joined")(event.target.value)}
              />
            </div>
          </div>
        </section>

        <section className="space-y-3 border-t border-border pt-6">
          <div>
            <h3 className="text-sm font-semibold">Ownership and lifecycle</h3>
            <p className="mt-0.5 text-xs text-muted-foreground">
              Product, owner, priority and account-level status.
            </p>
          </div>
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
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
              <p className="text-xs text-muted-foreground">
                Default Start advances after the first completed checklist task. Default Onboarding
                advances after an actual launch. Custom and inactive statuses stay manual.
              </p>
            </div>
            <LabeledSelect
              label="Priority"
              value={form["priority"] ?? ""}
              onChange={set("priority")}
              options={CLIENT_PRIORITY}
            />
            <ProductSelect
              value={form["primary_product_id"] ?? ""}
              onChange={set("primary_product_id")}
              products={productCatalog?.products ?? []}
              required={Boolean(profile?.is_manager)}
              disabled={!profile?.is_manager}
            />
            {profile?.is_manager ? (
              <AmSelect
                value={form["assigned_am_id"] ?? ""}
                onChange={set("assigned_am_id")}
                accountManagers={accountManagers ?? []}
              />
            ) : (
              <div className="space-y-1.5">
                <Label>Assigned AM</Label>
                <Input
                  value={amDisplayName(
                    (accountManagers ?? []).find((am) => am.id === client.assigned_am_id) ??
                      profile,
                  )}
                  disabled
                />
                <p className="text-xs text-muted-foreground">
                  Only a manager can reassign clients.
                </p>
              </div>
            )}
          </div>
        </section>

        <section className="space-y-3 border-t border-border pt-6">
          <div>
            <h3 className="text-sm font-semibold">Connected platforms</h3>
            <p className="mt-0.5 text-xs text-muted-foreground">
              Reference links and IDs. Delivery readiness is managed in Setup and Test slots.
            </p>
          </div>
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            {connectionFields.map(([key, label]) => (
              <div key={key} className="space-y-1.5">
                <Label htmlFor={key}>{label}</Label>
                <Input
                  id={key}
                  value={form[key] ?? ""}
                  onChange={(event) => set(key)(event.target.value)}
                  onBlur={
                    key === "slack_channel_id"
                      ? () => set(key)(normalizeSlackChannelId(form[key] ?? ""))
                      : undefined
                  }
                  placeholder={key === "slack_channel_id" ? "e.g. C012ABCDEF" : undefined}
                  autoCapitalize={key === "slack_channel_id" ? "characters" : undefined}
                  spellCheck={key === "slack_channel_id" ? false : undefined}
                />
              </div>
            ))}
          </div>
        </section>

        <section className="space-y-3 border-t border-border pt-6">
          <div>
            <h3 className="text-sm font-semibold">Internal context</h3>
            <p className="mt-0.5 text-xs text-muted-foreground">
              Stable background information. Current blockers are maintained in Account operation.
            </p>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="notes">Account notes</Label>
            <Textarea
              id="notes"
              rows={4}
              value={form["notes"] ?? ""}
              onChange={(event) => set("notes")(event.target.value)}
              placeholder="Long-term context that should remain attached to this account"
            />
          </div>
        </section>
      </div>

      <div className="flex flex-wrap items-center gap-3 border-t border-border bg-muted/20 px-5 py-4">
        <Button type="submit" disabled={saving}>
          {saving ? "Saving..." : "Save account"}
        </Button>
        <Button type="button" variant="ghost" onClick={onClose} disabled={saving}>
          Cancel
        </Button>
        {saved && <span className="text-xs text-success">Account saved.</span>}
      </div>
    </form>
  );
}
