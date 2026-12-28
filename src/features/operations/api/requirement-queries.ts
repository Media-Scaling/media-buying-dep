import { queryOptions, useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback } from "react";
import { supabase } from "@/integrations/supabase/client";
import { runWrite } from "@/lib/db";
import { invalidateAfterWrite } from "@/features/data-sync";
import { applyOptimistic } from "@/features/optimistic-cache";
import { patchById } from "@/lib/cache-patch";
import {
  activeRequirements,
  type ClientRequirement,
  type RequirementStatus,
  type StageRequirement,
} from "../model/requirements";
import {
  joinScopedRequirements,
  type ScopedClientRequirementRow,
} from "../model/close-model-scope";
import { operationsKeys } from "../query-keys";
import { stageRequirementKeys } from "../stage-requirement-keys";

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

/** The API returns at most 1000 rows per request and cuts the rest without an error. */
const PAGE_SIZE = 1000;

/**
 * Requirement rows of the active catalog entries, from client_requirements_scoped
 * (migration 0027: client_requirements plus `applies` for the client's close
 * model; RLS of client_requirements applies). The catalog is read first so
 * rows of archived requirements are never fetched, then joined in
 * joinScopedRequirements (the view has no relationship to embed).
 * Writes still go to client_requirements.
 *
 * Without `clientId` (grid, Today, search) only the rows that apply are read.
 */
async function getScopedRequirements(clientId?: string) {
  const catalog = await getStageRequirements();
  const activeIds = activeRequirements(catalog).map((requirement) => requirement.id);
  if (activeIds.length === 0) return [];
  const rows: ScopedClientRequirementRow[] = [];
  for (let from = 0; ; from += PAGE_SIZE) {
    const request = supabase
      .from("client_requirements_scoped")
      .select("*")
      .in("requirement_id", activeIds);
    const { data, error } = await (
      clientId ? request.eq("client_id", clientId) : request.eq("applies", true)
    )
      .order("id")
      .range(from, from + PAGE_SIZE - 1);
    if (error) throw error;
    rows.push(...((data ?? []) as ScopedClientRequirementRow[]));
    if ((data ?? []).length < PAGE_SIZE) break;
  }
  return joinScopedRequirements(rows, catalog);
}

/** One client's active requirements in stage order, each with `applies`. */
export function getClientRequirements(clientId: string) {
  return getScopedRequirements(clientId);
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

/** Every visible client's active requirements, each with `applies` (RLS decides which clients). */
export function getRequirementGrid() {
  return getScopedRequirements();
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
