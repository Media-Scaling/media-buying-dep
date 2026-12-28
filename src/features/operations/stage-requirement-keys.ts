/** Catalog of requirements per stage (stage_requirements, migration 0014). */
export const stageRequirementKeys = {
  all: ["stage-requirements"] as const,
  /** Which close models each requirement applies to (stage_requirement_close_models, 0027). */
  closeModelTags: () => [...stageRequirementKeys.all, "close-model-tags"] as const,
};
