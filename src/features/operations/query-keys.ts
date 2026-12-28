export const operationsKeys = {
  all: ["operations"] as const,
  /** One client's requirements (client_requirements with the catalog entry embedded). */
  clientRequirements: (clientId: string) =>
    [...operationsKeys.all, "client-requirements", clientId] as const,
  /**
   * close_model_checklists (0027): requirement and client counts per close model.
   * Under operations so client, requirement, catalog and close model changes all
   * refresh it.
   */
  closeModelChecklists: () => [...operationsKeys.all, "close-model-checklists"] as const,
  /** Every visible client's requirements (Assets grid, global search). */
  requirementGrid: () => [...operationsKeys.all, "requirement-grid"] as const,
  /** One client's ad test runs with their test (client profile, Ad tests tab). */
  clientAdTestRuns: (clientId: string) =>
    [...operationsKeys.all, "client-ad-test-runs", clientId] as const,
  /** ad_test_overview: one row per test (Ad tests page, global search). */
  adTestOverview: () => [...operationsKeys.all, "ad-test-overview"] as const,
  /** Every visible run with its client name (Ad tests page history and client filter). */
  adTestRuns: () => [...operationsKeys.all, "ad-test-runs"] as const,
};
