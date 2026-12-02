import { queryOptions, useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import {
  toAdTestOverview,
  type AdTestOverview,
  type AdTestRunWithClient,
  type ClientAdTestRun,
} from "../model/test-slot";
import { operationsKeys } from "../query-keys";

/** Every test (archived included) from ad_test_overview, newest first. */
export async function getAdTestOverview(): Promise<AdTestOverview[]> {
  const { data, error } = await supabase
    .from("ad_test_overview")
    .select("*")
    .order("created_at", { ascending: false });
  if (error) throw error;
  return (data ?? []).flatMap((row) => {
    const test = toAdTestOverview(row);
    return test ? [test] : [];
  });
}

/** Ad tests page and global search: one row per test with its open and last run. */
export function useAdTestOverview() {
  return useQuery({ queryKey: operationsKeys.adTestOverview(), queryFn: getAdTestOverview });
}

/** Every run the viewer can see, with its client name (run history, client filter). */
export async function getAdTestRuns(): Promise<AdTestRunWithClient[]> {
  const { data, error } = await supabase
    .from("ad_test_runs")
    .select("*, clients(name)")
    .order("created_at", { ascending: false });
  if (error) throw error;
  return (data ?? []).map(({ clients, ...run }) => ({ ...run, client_name: clients?.name ?? "—" }));
}

export function useAdTestRuns() {
  return useQuery({ queryKey: operationsKeys.adTestRuns(), queryFn: getAdTestRuns });
}

/** One client's runs with their test embedded. */
export async function getClientAdTestRuns(clientId: string): Promise<ClientAdTestRun[]> {
  const { data, error } = await supabase
    .from("ad_test_runs")
    .select("*, ad_tests(*)")
    .eq("client_id", clientId)
    .order("created_at", { ascending: false });
  if (error) throw error;
  return (data ?? []).flatMap(({ ad_tests, ...run }) =>
    ad_tests ? [{ ...run, test: ad_tests }] : [],
  );
}

/** Shared by useClientAdTestRuns and the client page loader. */
export function clientAdTestRunsQuery(clientId: string) {
  return queryOptions({
    queryKey: operationsKeys.clientAdTestRuns(clientId),
    queryFn: () => getClientAdTestRuns(clientId),
    enabled: Boolean(clientId),
  });
}

export function useClientAdTestRuns(clientId: string) {
  return useQuery(clientAdTestRunsQuery(clientId));
}
