import { useMutation, useQueryClient } from "@tanstack/react-query";
import { invalidateAfterWrite } from "@/features/data-sync";
import { supabase } from "@/integrations/supabase/client";
import {
  LOOKUP_NAME_MAX_LENGTH,
  LookupWriteError,
  normalizeLookupName,
} from "@/features/portfolio/lookup-lists";
import type { RequirementStage, StageRequirement } from "../model/requirements";
import { closeModelScopeError } from "./close-model-scope-queries";

/**
 * Writes to the requirement catalog (stage_requirements). Only admins
 * (capability process.manage) can write; the database enforces it.
 * Nothing is deleted: "Delete" archives the requirement, so client history
 * survives and the requirement drops out of every count.
 */
export type StageRequirementImportResult = {
  id: string;
  name: string;
  outcome: "created" | "restored" | "existing";
};

type DbError = { message: string; code?: string | null };

export const REQUIREMENT_NAME_MAX_LENGTH = LOOKUP_NAME_MAX_LENGTH;

export function stageRequirementWriteError(error: DbError, name?: string) {
  const code = error.code ?? null;
  switch (code) {
    case "23505":
      return new LookupWriteError(
        name
          ? `This stage already has a requirement named "${name}".`
          : "This stage already has a requirement with this name.",
        code,
      );
    case "42501":
      return new LookupWriteError("Only admins can change stage requirements.", code);
    case "23514":
    case "22001":
    case "23502":
      return new LookupWriteError(
        `Enter a name between 1 and ${REQUIREMENT_NAME_MAX_LENGTH} characters.`,
        code,
      );
    default:
      return new LookupWriteError(error.message, code);
  }
}

function assertName(raw: string) {
  const name = normalizeLookupName(raw);
  if (!name || name.length > REQUIREMENT_NAME_MAX_LENGTH) {
    throw stageRequirementWriteError({ message: "invalid name", code: "23514" });
  }
  return name;
}

export function useStageRequirementMutations() {
  const queryClient = useQueryClient();
  const refresh = () => invalidateAfterWrite(queryClient, "stage_requirements");

  /**
   * Adds a requirement at the end of a stage. The clients of `closeModelIds`
   * (empty = every close model) get it as "Not started"; no client changes
   * stage. An archived requirement with the same name is restored instead and
   * takes the chosen close models; an active one is returned as "existing",
   * unchanged. `scopeError`: it was added, but applies as it did before.
   */
  const create = useMutation({
    mutationFn: async ({
      stage,
      name,
      closeModelIds,
    }: {
      stage: RequirementStage;
      name: string;
      closeModelIds: string[];
    }) => {
      const clean = assertName(name);
      const { data, error } = await supabase.rpc("import_stage_requirements", {
        stage,
        names: [clean],
      });
      if (error) throw stageRequirementWriteError(error, clean);
      const [result] = (data ?? []) as StageRequirementImportResult[];
      if (!result) throw new LookupWriteError("Nothing was created.", null);
      // A new requirement starts without tags (every close model).
      const setScope =
        result.outcome === "restored" || (result.outcome === "created" && closeModelIds.length > 0);
      if (!setScope) return { ...result, scopeError: null };
      const { error: scopeError } = await supabase.rpc("set_requirement_close_models", {
        p_requirement_id: result.id,
        p_close_model_ids: closeModelIds,
      });
      return { ...result, scopeError: scopeError && closeModelScopeError(scopeError).message };
    },
    onSuccess: refresh,
  });

  /** Renames a requirement. Clients keep their status, link and notes. */
  const rename = useMutation({
    mutationFn: async ({ id, name }: { id: string; name: string }) => {
      const clean = assertName(name);
      const { data, error } = await supabase
        .from("stage_requirements")
        .update({ name: clean })
        .eq("id", id)
        .select("*")
        .single();
      if (error) throw stageRequirementWriteError(error, clean);
      return data as StageRequirement;
    },
    onSuccess: refresh,
  });

  /** Archives ("Delete" in the UI) or restores a requirement. */
  const setArchived = useMutation({
    mutationFn: async ({ id, archived }: { id: string; archived: boolean }) => {
      const { data, error } = await supabase
        .from("stage_requirements")
        .update({ archived_at: archived ? new Date().toISOString() : null })
        .eq("id", id)
        .select("*")
        .single();
      if (error) throw stageRequirementWriteError(error);
      return data as StageRequirement;
    },
    onSuccess: refresh,
  });

  /** Sets sort_order 10, 20, 30... in the order of `ids` within one stage. */
  const reorder = useMutation({
    mutationFn: async ({ stage, ids }: { stage: RequirementStage; ids: string[] }) => {
      const { error } = await supabase.rpc("reorder_stage_requirements", { stage, ids });
      if (error) throw stageRequirementWriteError(error);
    },
    onSuccess: refresh,
  });

  return { create, rename, setArchived, reorder };
}
