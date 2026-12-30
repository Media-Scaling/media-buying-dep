import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { invalidateAfterWrite } from "@/features/data-sync";
import { canAccess } from "@/features/management/access-control";
import { useCurrentProfile } from "@/features/management/queries";
import { useClientOverview } from "@/features/portfolio/queries";
import type { DateRange } from "@/lib/compare-periods";
import { syncAllMessage } from "../meta-model";
import { syncAllMeta, useMetaPeriod } from "../meta-queries";

/**
 * "Sync all from Meta": reads every connected client now (admins and managers).
 * Hidden while the database has no Meta data to show.
 */
export function SyncAllMeta({ range }: { range: DateRange }) {
  const queryClient = useQueryClient();
  const { data: profile } = useCurrentProfile();
  const { data: meta } = useMetaPeriod(range);
  const { data: clients } = useClientOverview();
  const [syncing, setSyncing] = useState(false);

  if (!meta || !canAccess(profile?.role, "clients.sync_meta")) return null;

  async function syncAll() {
    setSyncing(true);
    try {
      const outcome = await syncAllMeta();
      const names = new Map(
        (clients ?? []).map((client) => [client.client_id, client.business || client.name]),
      );
      const message = syncAllMessage(outcome, (id) => names.get(id) ?? "Unknown client");
      if (message.detail) {
        toast.warning(message.title, {
          description: <span className="whitespace-pre-line">{message.detail}</span>,
          duration: 20_000,
          closeButton: true,
        });
      } else if (outcome.updated > 0) toast.success(message.title);
      else toast.info(message.title);
    } catch (error) {
      toast.error("Couldn't sync from Meta", { description: (error as Error).message });
    }
    setSyncing(false);
    // Clients read before a failure are already saved.
    void invalidateAfterWrite(queryClient, "meta");
  }

  return (
    <Button
      type="button"
      size="sm"
      variant="outline"
      disabled={syncing}
      aria-busy={syncing || undefined}
      onClick={() => void syncAll()}
    >
      {syncing ? "Syncing..." : "Sync all from Meta"}
    </Button>
  );
}
