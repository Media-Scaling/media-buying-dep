import { useQueryClient } from "@tanstack/react-query";
import { useCallback } from "react";
import { supabase } from "@/integrations/supabase/client";
import { runWrite } from "@/lib/db";
import { portfolioKeys } from "@/features/portfolio/query-keys";
import type { SetupStatus, SetupStep } from "../model/setup";
import { operationsKeys } from "../query-keys";

export type AssetPatch = { status?: SetupStatus; link?: string | null; notes?: string | null };

/**
 * Updates one asset of one client (client_assets is unique per client + asset)
 * and refreshes every view that counts assets: the client's checklist, the
 * cross-client grid, the client list, progress and the risk overview (an asset
 * change also touches clients.last_update).
 */
export function useUpdateAsset() {
  const queryClient = useQueryClient();
  return useCallback(
    async (clientId: string, asset: SetupStep, patch: AssetPatch) => {
      const ok = await runWrite(
        supabase.from("client_assets").update(patch).eq("client_id", clientId).eq("asset", asset),
        { error: "Couldn't save this asset" },
      );
      if (!ok) return false;
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: operationsKeys.setupChecks(clientId) }),
        queryClient.invalidateQueries({ queryKey: operationsKeys.setupSummary() }),
        queryClient.invalidateQueries({ queryKey: portfolioKeys.all }),
      ]);
      return true;
    },
    [queryClient],
  );
}
