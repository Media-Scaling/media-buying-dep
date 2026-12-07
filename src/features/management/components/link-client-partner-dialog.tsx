import { useId, useState } from "react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import type { ClientPartner } from "@/features/portfolio/client-partners";
import { amDisplayName, type AccountManager } from "@/lib/am";

/**
 * Entries a user can be linked to: active entries no one else is linked to, plus
 * the entry already linked to this user (linking again is a no-op in the database).
 */
function linkableClientPartners(partners: readonly ClientPartner[] | undefined, profileId: string) {
  return (partners ?? []).filter(
    (partner) =>
      partner.profile_id === profileId ||
      (partner.archived_at === null && partner.profile_id === null),
  );
}

/**
 * Makes a user a Client Partner: links them to their entry of the Client Partner
 * list (link_client_partner, admins only), which also sets their role and gives
 * them every client of that entry. The database message is shown on failure.
 */
export function LinkClientPartnerDialog({
  member,
  partners,
  onOpenChange,
  onDone,
}: {
  member: AccountManager;
  /** The whole Client Partner list (useClientPartners). */
  partners: readonly ClientPartner[] | undefined;
  onOpenChange: (open: boolean) => void;
  onDone: () => Promise<void>;
}) {
  const selectId = useId();
  const options = linkableClientPartners(partners, member.id);
  const current = options.find((partner) => partner.profile_id === member.id);
  const [entryId, setEntryId] = useState(current?.id ?? "");
  const [saving, setSaving] = useState(false);
  const memberName = amDisplayName(member);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!entryId) return;
    setSaving(true);
    const { data, error } = await supabase.rpc("link_client_partner", {
      p_client_partner_id: entryId,
      p_profile_id: member.id,
    });
    setSaving(false);
    if (error) {
      toast.error("Couldn't link the Client Partner", { description: error.message });
      return;
    }
    const count = Number(data ?? 0);
    toast.success(`${memberName} is now a Client Partner`, {
      description: `${count} client${count === 1 ? "" : "s"} linked.`,
    });
    await onDone();
  }

  return (
    <Dialog open onOpenChange={(open) => !saving && onOpenChange(open)}>
      <DialogContent className="sm:max-w-md">
        <form onSubmit={submit} className="space-y-4">
          <DialogHeader>
            <DialogTitle>Make {memberName} a Client Partner</DialogTitle>
            <DialogDescription>
              Choose their name in the Client Partner list. Their role becomes Client Partner and
              they see every client of that entry.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-1.5">
            <Label htmlFor={selectId}>Client Partner list entry</Label>
            <select
              id={selectId}
              value={entryId}
              onChange={(event) => setEntryId(event.target.value)}
              disabled={saving || partners === undefined || options.length === 0}
              aria-busy={partners === undefined || undefined}
              className="h-9 w-full rounded-md border border-input bg-background px-2 text-sm"
            >
              <option value="">
                {partners === undefined
                  ? "Loading..."
                  : options.length === 0
                    ? "No free entries"
                    : "Choose an entry"}
              </option>
              {options.map((partner) => (
                <option key={partner.id} value={partner.id}>
                  {partner.name}
                </option>
              ))}
            </select>
            <p className="text-xs text-muted-foreground">
              {options.length === 0 && partners !== undefined
                ? "Every active entry is already linked. Add the name in Settings, Client lists."
                : "Entries already linked to someone else and archived entries are not listed."}
            </p>
          </div>

          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              disabled={saving}
              onClick={() => onOpenChange(false)}
            >
              Cancel
            </Button>
            <Button type="submit" disabled={!entryId || saving}>
              {saving ? "Linking..." : "Link"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
