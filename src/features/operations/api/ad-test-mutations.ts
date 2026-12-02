import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { invalidateAfterWrite } from "@/features/data-sync";
import { applyOptimistic, type CachePatch } from "@/features/optimistic-cache";
import { patchById, removeById } from "@/lib/cache-patch";
import { queueWrite } from "@/lib/write-queue";
import {
  adTestErrorMessage,
  type AdTestIdea,
  type AdTestRun,
  type AdTestRunUpdate,
  type AdTestUpdate,
} from "../model/test-slot";
import { operationsKeys } from "../query-keys";

export type { AdTestIdea };

type DbError = { code?: string | null; message: string };

function fail(title: string, error: DbError | null) {
  console.error(`[db] ${title}:`, error);
  toast.error(title, { description: adTestErrorMessage(error, "Try again in a moment.") });
  return false as const;
}

/** RLS hides a row the caller can't change: the write "succeeds" on 0 rows. */
const NOT_ALLOWED = { code: "42501", message: "" };

/** Every cached list of runs: the Ad tests page history and each client's Ad tests tab. */
function runListPatches(update: (runs: AdTestRun[]) => AdTestRun[]): CachePatch[] {
  const patch = (data: unknown) => update(data as AdTestRun[]);
  return [
    { queryKey: operationsKeys.adTestRuns(), update: patch },
    { queryKey: [...operationsKeys.all, "client-ad-test-runs"], update: patch },
  ];
}

/**
 * Every ad test write. Each one reports failures with a readable toast and
 * refreshes the Ad tests page, the client profile, global search and the
 * client counts (client_overview counts runs).
 *
 * The refresh runs in the background (C22): a write resolves (and its dialog
 * closes) after the write alone. Run edits change the cached run at once and
 * deleted runs leave the lists at once; new tests and runs and test edits
 * show when the refresh lands, a moment later.
 */
export function useAdTestActions() {
  const queryClient = useQueryClient();
  const refresh = () => void invalidateAfterWrite(queryClient, "ad_tests", "ad_test_runs");

  async function createTest(idea: AdTestIdea) {
    const { error } = await queueWrite(supabase.from("ad_tests").insert(idea));
    if (error) return fail("Couldn't create this ad test", error);
    toast.success("Ad test created");
    refresh();
    return true;
  }

  async function updateTest(testId: string, patch: AdTestUpdate, success = "Ad test saved") {
    const { data, error } = await queueWrite(
      supabase.from("ad_tests").update(patch).eq("id", testId).select("id"),
    );
    if (error) return fail("Couldn't save this ad test", error);
    if (!data?.length) return fail("Couldn't save this ad test", NOT_ALLOWED);
    toast.success(success);
    refresh();
    return true;
  }

  async function deleteTest(testId: string) {
    const { data, error } = await queueWrite(
      supabase.from("ad_tests").delete().eq("id", testId).select("id"),
    );
    if (error) return fail("Couldn't delete this ad test", error);
    if (!data?.length) {
      toast.error("Couldn't delete this ad test", {
        description: "Only a manager or the person who created it can delete it.",
      });
      return false;
    }
    toast.success("Ad test deleted");
    refresh();
    return true;
  }

  async function startRun(testId: string, clientId: string) {
    const { error } = await queueWrite(
      supabase.rpc("start_ad_test_run", {
        test_id: testId,
        client_id: clientId,
      }),
    );
    if (error) return fail("Couldn't start this run", error);
    toast.success("Run started (Briefed)");
    refresh();
    return true;
  }

  async function createTestForClient(clientId: string, idea: AdTestIdea) {
    // Optional RPC arguments are left out when empty (the function defaults them to null).
    const { error } = await queueWrite(
      supabase.rpc("create_ad_test_for_client", {
        client_id: clientId,
        angle: idea.angle,
        ...(idea.hook ? { hook: idea.hook } : {}),
        ...(idea.awareness_level ? { awareness_level: idea.awareness_level } : {}),
        ...(idea.format ? { format: idea.format } : {}),
        ...(idea.creative_link ? { creative_link: idea.creative_link } : {}),
        ...(idea.notes ? { notes: idea.notes } : {}),
      }),
    );
    if (error) return fail("Couldn't create this ad test", error);
    toast.success("Ad test created and started (Briefed)");
    refresh();
    return true;
  }

  async function updateRun(runId: string, patch: AdTestRunUpdate) {
    const rollback = await applyOptimistic(
      queryClient,
      runListPatches((runs) => patchById(runs, runId, patch as Partial<AdTestRun>)),
    );
    const { data, error } = await queueWrite(
      supabase.from("ad_test_runs").update(patch).eq("id", runId).select("id"),
    );
    if (error || !data?.length) rollback();
    if (error) return fail("Couldn't save this run", error);
    if (!data?.length) return fail("Couldn't save this run", NOT_ALLOWED);
    toast.success("Run saved");
    refresh();
    return true;
  }

  async function deleteRun(runId: string) {
    const { data, error } = await queueWrite(
      supabase.from("ad_test_runs").delete().eq("id", runId).select("id"),
    );
    if (error) return fail("Couldn't delete this run", error);
    if (!data?.length) return fail("Couldn't delete this run", NOT_ALLOWED);
    toast.success("Run deleted");
    await applyOptimistic(
      queryClient,
      runListPatches((runs) => removeById(runs, runId)),
    );
    refresh();
    return true;
  }

  return {
    createTest,
    updateTest,
    deleteTest,
    startRun,
    createTestForClient,
    updateRun,
    deleteRun,
  };
}
