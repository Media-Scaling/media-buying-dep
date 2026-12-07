import { useQueryClient } from "@tanstack/react-query";
import { useCallback } from "react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { invalidateAfterWrite } from "@/features/data-sync";
import type { ClientOverviewRow } from "@/features/portfolio/client-overview";
import { patchClientsInCache } from "@/features/portfolio/client-cache";
import { clientFieldUpdate, type ClientFieldKey } from "@/features/portfolio/client-page-model";
import { runWrite } from "@/lib/db";
import {
  DUPLICATE_CLIENT_MESSAGE,
  clientIdentityError,
  findClientByIdentity,
} from "@/lib/client-identity";

/** Saves one client field; false when nothing was saved (the reason is already shown). */
export type SaveField = (key: ClientFieldKey, raw: string, label: string) => Promise<boolean>;

/**
 * Single-field save for the Details and Links groups, with the same checks as
 * the old client form: duplicate name + company, the identity index error and
 * the Media Buyer rule (only admins and managers change it; the page only offers it to them).
 *
 * Optimistic (C22): the new value shows on the page and in every client list
 * as soon as the checks pass; a failed write puts the old value back. The
 * save resolves after the write alone; the screens refresh in the background.
 */
export function useSaveClientField(client: ClientOverviewRow): SaveField {
  const queryClient = useQueryClient();
  const { client_id: clientId, name, business } = client;
  return useCallback(
    async (key, raw, label) => {
      const update = clientFieldUpdate(key, raw);
      if (!update.ok) {
        toast.error(update.error);
        return false;
      }
      if (key === "name" || key === "business") {
        const nextName = key === "name" ? (update.payload.name ?? name) : name;
        const nextBusiness = key === "business" ? (update.payload.business ?? null) : business;
        try {
          const existing = await findClientByIdentity(nextName, nextBusiness, clientId);
          if (existing) {
            toast.error(DUPLICATE_CLIENT_MESSAGE);
            return false;
          }
        } catch (validationError) {
          toast.error("Couldn't check for duplicates", {
            description: (validationError as Error).message,
          });
          return false;
        }
      }
      const rollback = await patchClientsInCache(queryClient, [clientId], update.payload);
      const ok = await runWrite(
        supabase.from("clients").update(update.payload).eq("id", clientId),
        {
          error: (writeError) =>
            clientIdentityError(writeError, `Couldn't save ${label.toLowerCase()}`),
          success: `${label} saved`,
        },
      );
      if (ok) void invalidateAfterWrite(queryClient, "clients");
      else rollback();
      return ok;
    },
    [business, clientId, name, queryClient],
  );
}
