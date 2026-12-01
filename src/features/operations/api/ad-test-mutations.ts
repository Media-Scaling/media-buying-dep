import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { invalidateAfterWrite } from "@/features/data-sync";
import {
  adTestErrorMessage,
  type AdTestIdea,
  type AdTestRunUpdate,
  type AdTestUpdate,
} from "../model/test-slot";

export type { AdTestIdea };

type DbError = { code?: string | null; message: string };

function fail(title: string, error: DbError | null) {
  console.error(`[db] ${title}:`, error);
  toast.error(title, { description: adTestErrorMessage(error, "Try again in a moment.") });
  return false as const;
}

/** RLS hides a row the caller can't change: the write "succeeds" on 0 rows. */
const NOT_ALLOWED = { code: "42501", message: "" };

/**
 * Every ad test write. Each one reports failures with a readable toast and
 * refreshes the Ad tests page, the client profile, global search and the
 * client counts (client_overview counts runs).
 */
export function useAdTestActions() {
  const queryClient = useQueryClient();
  const refresh = () => invalidateAfterWrite(queryClient, "ad_tests", "ad_test_runs");

  async function createTest(idea: AdTestIdea) {
    const { error } = await supabase.from("ad_tests").insert(idea);
    if (error) return fail("Couldn't create this ad test", error);
    toast.success("Ad test created");
    await refresh();
    return true;
  }

  async function updateTest(testId: string, patch: AdTestUpdate, success = "Ad test saved") {
    const { data, error } = await supabase
      .from("ad_tests")
      .update(patch)
      .eq("id", testId)
      .select("id");
    if (error) return fail("Couldn't save this ad test", error);
    if (!data?.length) return fail("Couldn't save this ad test", NOT_ALLOWED);
    toast.success(success);
    await refresh();
    return true;
  }

  async function deleteTest(testId: string) {
    const { data, error } = await supabase.from("ad_tests").delete().eq("id", testId).select("id");
    if (error) return fail("Couldn't delete this ad test", error);
    if (!data?.length) {
      toast.error("Couldn't delete this ad test", {
        description: "Only a manager or the person who created it can delete it.",
      });
      return false;
    }
    toast.success("Ad test deleted");
    await refresh();
    return true;
  }

  async function startRun(testId: string, clientId: string) {
    const { error } = await supabase.rpc("start_ad_test_run", {
      test_id: testId,
      client_id: clientId,
    });
    if (error) return fail("Couldn't start this run", error);
    toast.success("Run started (Briefed)");
    await refresh();
    return true;
  }

  async function createTestForClient(clientId: string, idea: AdTestIdea) {
    // Optional RPC arguments are left out when empty (the function defaults them to null).
    const { error } = await supabase.rpc("create_ad_test_for_client", {
      client_id: clientId,
      angle: idea.angle,
      ...(idea.hook ? { hook: idea.hook } : {}),
      ...(idea.awareness_level ? { awareness_level: idea.awareness_level } : {}),
      ...(idea.format ? { format: idea.format } : {}),
      ...(idea.creative_link ? { creative_link: idea.creative_link } : {}),
      ...(idea.notes ? { notes: idea.notes } : {}),
    });
    if (error) return fail("Couldn't create this ad test", error);
    toast.success("Ad test created and started (Briefed)");
    await refresh();
    return true;
  }

  async function updateRun(runId: string, patch: AdTestRunUpdate) {
    const { data, error } = await supabase
      .from("ad_test_runs")
      .update(patch)
      .eq("id", runId)
      .select("id");
    if (error) return fail("Couldn't save this run", error);
    if (!data?.length) return fail("Couldn't save this run", NOT_ALLOWED);
    toast.success("Run saved");
    await refresh();
    return true;
  }

  async function deleteRun(runId: string) {
    const { data, error } = await supabase
      .from("ad_test_runs")
      .delete()
      .eq("id", runId)
      .select("id");
    if (error) return fail("Couldn't delete this run", error);
    if (!data?.length) return fail("Couldn't delete this run", NOT_ALLOWED);
    toast.success("Run deleted");
    await refresh();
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
