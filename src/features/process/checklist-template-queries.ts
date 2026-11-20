import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import type { Tables } from "@/integrations/supabase/types";
import { processKeys } from "./query-keys";

export type ChecklistTemplate = Tables<"checklist_templates">;
export type ChecklistTemplateVersion = Tables<"checklist_template_versions">;
export type ChecklistTemplatePhase = Tables<"checklist_template_phases">;
export type ChecklistTemplateItem = Tables<"checklist_template_items">;

export type ChecklistTemplateEditorData = {
  template: ChecklistTemplate | null;
  versions: ChecklistTemplateVersion[];
  published: ChecklistTemplateVersion | null;
  draft: ChecklistTemplateVersion | null;
  phases: ChecklistTemplatePhase[];
  items: ChecklistTemplateItem[];
  affectedClientCount: number;
};

export async function getChecklistTemplateEditor(): Promise<ChecklistTemplateEditorData> {
  const templateResult = await supabase
    .from("checklist_templates")
    .select("*")
    .order("created_at")
    .limit(1)
    .maybeSingle();
  if (templateResult.error) throw templateResult.error;

  const template = templateResult.data;
  if (!template) {
    return {
      template: null,
      versions: [],
      published: null,
      draft: null,
      phases: [],
      items: [],
      affectedClientCount: 0,
    };
  }

  const versionsResult = await supabase
    .from("checklist_template_versions")
    .select("*")
    .eq("template_id", template.id)
    .order("version_number", { ascending: false });
  if (versionsResult.error) throw versionsResult.error;

  const versions = versionsResult.data ?? [];
  const published = versions.find((version) => version.status === "published") ?? null;
  const draft = versions.find((version) => version.status === "draft") ?? null;
  const visibleVersionIds = [published?.id, draft?.id].filter(Boolean) as string[];

  if (visibleVersionIds.length === 0) {
    return { template, versions, published, draft, phases: [], items: [], affectedClientCount: 0 };
  }

  const [phasesResult, itemsResult, clientsResult] = await Promise.all([
    supabase
      .from("checklist_template_phases")
      .select("*")
      .in("template_version_id", visibleVersionIds)
      .order("phase_order"),
    supabase
      .from("checklist_template_items")
      .select("*")
      .in("template_version_id", visibleVersionIds)
      .order("item_order"),
    published
      ? supabase
          .from("clients")
          .select("id", { count: "exact", head: true })
          .eq("checklist_template_version_id", published.id)
      : Promise.resolve({ count: 0, error: null }),
  ]);
  if (phasesResult.error) throw phasesResult.error;
  if (itemsResult.error) throw itemsResult.error;
  if (clientsResult.error) throw clientsResult.error;

  return {
    template,
    versions,
    published,
    draft,
    phases: phasesResult.data ?? [],
    items: itemsResult.data ?? [],
    affectedClientCount: clientsResult.count ?? 0,
  };
}

export function useChecklistTemplateEditor() {
  return useQuery({
    queryKey: processKeys.checklistTemplates(),
    queryFn: getChecklistTemplateEditor,
  });
}
