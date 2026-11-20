import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import type { ChecklistItem, Commitment, TemplateItem } from "@/lib/am";
import { processKeys } from "./query-keys";

export type PublishedChecklistDefinition = {
  versionId: string;
  versionNumber: number;
  phases: Array<{ id: string; phaseKey: string; phaseOrder: number; phaseName: string }>;
  itemCount: number;
};

export async function getPublishedChecklistDefinition(): Promise<PublishedChecklistDefinition | null> {
  const version = await supabase
    .from("checklist_template_versions")
    .select("id,version_number")
    .eq("status", "published")
    .order("published_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (version.error) throw version.error;
  if (!version.data) return null;

  const [phases, items] = await Promise.all([
    supabase
      .from("checklist_template_phases")
      .select("id,phase_key,phase_order,phase_name")
      .eq("template_version_id", version.data.id)
      .eq("is_active", true)
      .order("phase_order"),
    supabase
      .from("checklist_template_items")
      .select("id,phase_id")
      .eq("template_version_id", version.data.id)
      .eq("is_active", true),
  ]);
  if (phases.error) throw phases.error;
  if (items.error) throw items.error;

  const activePhases = phases.data ?? [];
  const activePhaseIds = new Set(activePhases.map((phase) => phase.id));

  return {
    versionId: version.data.id,
    versionNumber: version.data.version_number,
    phases: activePhases.map((phase) => ({
      id: phase.id,
      phaseKey: phase.phase_key,
      phaseOrder: phase.phase_order,
      phaseName: phase.phase_name,
    })),
    itemCount: (items.data ?? []).filter((item) => activePhaseIds.has(item.phase_id)).length,
  };
}

export function usePublishedChecklistDefinition() {
  return useQuery({
    queryKey: processKeys.publishedChecklist(),
    queryFn: getPublishedChecklistDefinition,
  });
}

export async function getClientChecklist(clientId: string) {
  const items = await supabase
    .from("client_checklist_items")
    .select("*")
    .eq("client_id", clientId)
    .is("retired_at", null);
  if (items.error) throw items.error;

  const clientItems = (items.data ?? []) as unknown as ChecklistItem[];
  if (clientItems.length === 0) return { template: [], items: clientItems };

  const template = await supabase
    .from("checklist_template_items")
    .select("*")
    .in(
      "id",
      clientItems.map((item) => item.template_item_id),
    )
    .eq("is_active", true)
    .order("phase_number")
    .order("item_order");
  if (template.error) throw template.error;

  return {
    template: (template.data ?? []) as unknown as TemplateItem[],
    items: clientItems,
  };
}

export function useClientChecklist(clientId: string) {
  return useQuery({
    queryKey: processKeys.checklist(clientId),
    queryFn: () => getClientChecklist(clientId),
    enabled: Boolean(clientId),
  });
}

export type CommitmentWithClient = Commitment & { client_name: string };

export async function getCommitmentsData() {
  const { data, error } = await supabase
    .from("client_commitments")
    .select("*, clients(name)")
    .order("due_date", { ascending: true, nullsFirst: false });
  if (error) throw error;
  return ((data ?? []) as unknown as Array<Commitment & { clients: { name: string } | null }>).map(
    (commitment) => ({
      ...commitment,
      client_name: commitment.clients?.name ?? "—",
    }),
  ) as CommitmentWithClient[];
}

export function useCommitmentsData() {
  return useQuery({ queryKey: processKeys.commitments(), queryFn: getCommitmentsData });
}

export async function getClientCommitments(clientId: string) {
  const { data, error } = await supabase
    .from("client_commitments")
    .select("*")
    .eq("client_id", clientId)
    .order("created_at", { ascending: false });
  if (error) throw error;
  return (data ?? []) as unknown as Commitment[];
}

export function useClientCommitments(clientId: string) {
  return useQuery({
    queryKey: processKeys.commitments(clientId),
    queryFn: () => getClientCommitments(clientId),
    enabled: Boolean(clientId),
  });
}
