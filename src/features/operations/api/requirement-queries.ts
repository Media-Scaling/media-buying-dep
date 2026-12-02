import { queryOptions, useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback } from "react";
import { supabase } from "@/integrations/supabase/client";
import { runWrite } from "@/lib/db";
import { invalidateAfterWrite } from "@/features/data-sync";
import { applyOptimistic } from "@/features/optimistic-cache";
import { patchById } from "@/lib/cache-patch";
import {
  activeClientRequirements,
  type ClientRequirement,
  type RequirementStatus,
  type StageRequirement,
} from "../model/requirements";
import { operationsKeys } from "../query-keys";
import { stageRequirementKeys } from "../stage-requirement-keys";

/** client_requirements with the catalog entry embedded; archived requirements are left out. */
const CLIENT_REQUIREMENT_SELECT = "*, stage_requirements!inner(*)";

/** Every requirement of every stage, archived included (Settings shows both). */
export async function getStageRequirements() {
  const { data, error } = await supabase
    .from("stage_requirements")
    .select("*")
    .order("stage")
    .order("sort_order")
    .order("name");
  if (error) throw error;
  return (data ?? []) as StageRequirement[];
}

export function useStageRequirements() {
  return useQuery({ queryKey: stageRequirementKeys.all, queryFn: getStageRequirements });
}

/** One client's active requirements, in stage order. */
export async function getClientRequirements(clientId: string) {
  const { data, error } = await supabase
    .from("client_requirements")
    .select(CLIENT_REQUIREMENT_SELECT)
    .eq("client_id", clientId)
    .is("stage_requirements.archived_at", null);
  if (error) throw error;
  return activeClientRequirements((data ?? []) as ClientRequirement[]);
}

/** Shared by useClientRequirements and the client page loader. */
export function clientRequirementsQuery(clientId: string) {
  return queryOptions({
    queryKey: operationsKeys.clientRequirements(clientId),
    queryFn: () => getClientRequirements(clientId),
    enabled: Boolean(clientId),
  });
}

export function useClientRequirements(clientId: string) {
  return useQuery(clientRequirementsQuery(clientId));
}

/** Every visible client's active requirements (RLS decides which clients). */
export async function getRequirementGrid() {
  const { data, error } = await supabase
    .from("client_requirements")
    .select(CLIENT_REQUIREMENT_SELECT)
    .is("stage_requirements.archived_at", null);
  if (error) throw error;
  return activeClientRequirements((data ?? []) as ClientRequirement[]);
}

/** Shared by useRequirementGrid and the Today loader. */
export function requirementGridQuery() {
  return queryOptions({ queryKey: operationsKeys.requirementGrid(), queryFn: getRequirementGrid });
}

export function useRequirementGrid() {
  return useQuery(requirementGridQuery());
}

export type RequirementPatch = {
  status?: RequirementStatus;
  link?: string | null;
  notes?: string | null;
};

/**
 * Updates one client requirement (status, link or notes: the only columns the
 * API may change). The database logs the change, moves clients.last_update
 * and, when this approves the last open requirement of the client's current
 * stage, moves the client to the next stage. The app then refreshes every
 * screen that shows requirements or the client's stage.
 *
 * Optimistic (C22): the row changes at once in the client's checklist, the
 * Requirements grid and Today; a failed write restores it. The save resolves
 * after the write alone; counts, stage and the other screens refresh in the
 * background.
 */
export function useUpdateRequirement() {
  const queryClient = useQueryClient();
  return useCallback(
    async (rowId: string, patch: RequirementPatch) => {
      const update = (rows: unknown) => patchById(rows as ClientRequirement[], rowId, patch);
      const rollback = await applyOptimistic(queryClient, [
        { queryKey: [...operationsKeys.all, "client-requirements"], update },
        { queryKey: operationsKeys.requirementGrid(), update },
      ]);
      const ok = await runWrite(
        supabase.from("client_requirements").update(patch).eq("id", rowId),
        { error: "Couldn't save this requirement" },
      );
      if (!ok) {
        rollback();
        return false;
      }
      void invalidateAfterWrite(queryClient, "client_requirements");
      return true;
    },
    [queryClient],
  );
}
