import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { invalidateAfterWrite } from "@/features/data-sync";
import { supabase } from "@/integrations/supabase/client";
import { LookupWriteError } from "@/features/portfolio/lookup-lists";
import type { CloseModelChecklist, RequirementCloseModelTag } from "../model/close-model-scope";
import { operationsKeys } from "../query-keys";
import { stageRequirementKeys } from "../stage-requirement-keys";

/**
 * Requirements by close model (migration 0027). Everyone signed in reads the
 * tags and the checklist counts; only admins change tags, and only
 * through the two RPCs (the database enforces both). Tag changes never
 * move a client: only a requirement status change can auto-advance.
 */

type DbError = { message: string; code?: string | null };

/** Turns an RPC error into a message ready to show. */
export function closeModelScopeError(error: DbError) {
  const code = error.code ?? null;
  if (code === "42501") {
    return new LookupWriteError("Only admins can change where requirements apply.", code);
  }
  // 22023: "Close model is not in the list or is archived." and similar, already readable.
  return new LookupWriteError(error.message, code);
}

/** Every tag (requirement -> close model). A requirement without tags applies to all. */
export async function getRequirementCloseModelTags() {
  const { data, error } = await supabase
    .from("stage_requirement_close_models")
    .select("requirement_id, close_model_id, created_at");
  if (error) throw error;
  return (data ?? []) as RequirementCloseModelTag[];
}

export function useRequirementCloseModelTags() {
  return useQuery({
    queryKey: stageRequirementKeys.closeModelTags(),
    queryFn: getRequirementCloseModelTags,
  });
}

/** Requirement and client counts per non-archived close model (close_model_checklists). */
export async function getCloseModelChecklists() {
  const { data, error } = await supabase
    .from("close_model_checklists")
    .select("close_model_id, requirement_count, client_count");
  if (error) throw error;
  // View columns come back nullable in the generated types; every row has an id.
  return (data ?? []).flatMap((row): CloseModelChecklist[] =>
    row.close_model_id
      ? [
          {
            close_model_id: row.close_model_id,
            requirement_count: Number(row.requirement_count ?? 0),
            client_count: Number(row.client_count ?? 0),
          },
        ]
      : [],
  );
}

export function useCloseModelChecklists() {
  return useQuery({
    queryKey: operationsKeys.closeModelChecklists(),
    queryFn: getCloseModelChecklists,
  });
}

export function useCloseModelScopeMutations() {
  const queryClient = useQueryClient();

  /**
   * Replaces the close models a requirement applies to. An empty list means
   * all close models. Clients of a dropped close model stop seeing it; their
   * statuses stay in history.
   */
  const setRequirementCloseModels = useMutation({
    mutationFn: async ({
      requirementId,
      closeModelIds,
    }: {
      requirementId: string;
      closeModelIds: string[];
    }) => {
      const { error } = await supabase.rpc("set_requirement_close_models", {
        p_requirement_id: requirementId,
        p_close_model_ids: closeModelIds,
      });
      if (error) throw closeModelScopeError(error);
    },
    onSuccess: () => invalidateAfterWrite(queryClient, "stage_requirement_close_models"),
  });

  /**
   * Tags `target` on every requirement tagged with `source` (idempotent).
   * Returns how many requirements got the tag.
   */
  const copyRequirements = useMutation({
    mutationFn: async ({ target, source }: { target: string; source: string }) => {
      const { data, error } = await supabase.rpc("copy_close_model_requirements", {
        p_target: target,
        p_source: source,
      });
      if (error) throw closeModelScopeError(error);
      return Number(data ?? 0);
    },
    onSuccess: () => invalidateAfterWrite(queryClient, "stage_requirement_close_models"),
  });

  return { setRequirementCloseModels, copyRequirements };
}
