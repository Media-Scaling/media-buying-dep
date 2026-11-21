import { useQueryClient } from "@tanstack/react-query";
import { useCallback } from "react";
import { supabase } from "@/integrations/supabase/client";
import { runWrite } from "@/lib/db";
import { invalidateAfterWrite } from "@/features/data-sync";
import type { SetupStatus, SetupStep } from "../model/setup";

export type AssetPatch = { status?: SetupStatus; link?: string | null; notes?: string | null };

/**
 * Updates one asset of one client (client_assets is unique per client + asset).
 * The database moves clients.last_update and logs the change; the app then
 * refreshes every screen that reads assets: client tabs and activity, the
 * Assets grid, Overview, Pipeline, the client list and the client page.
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
      await invalidateAfterWrite(queryClient, "client_assets");
      return true;
    },
    [queryClient],
  );
}
