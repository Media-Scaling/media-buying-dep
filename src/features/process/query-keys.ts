export const processKeys = {
  all: ["process"] as const,
  checklistTemplates: () => [...processKeys.all, "checklist-templates"] as const,
  publishedChecklist: () => [...processKeys.all, "published-checklist"] as const,
  checklist: (clientId: string) => [...processKeys.all, "checklist", clientId] as const,
  commitments: (clientId?: string) =>
    clientId
      ? ([...processKeys.all, "commitments", clientId] as const)
      : ([...processKeys.all, "commitments"] as const),
};
