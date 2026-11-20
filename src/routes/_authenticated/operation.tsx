import { createFileRoute } from "@tanstack/react-router";
import { OperationPage } from "@/features/operations";
import { requireCapabilityAccess } from "@/features/management/authorization";

export const Route = createFileRoute("/_authenticated/operation")({
  head: () => ({
    meta: [
      { title: "Action queue | Media Buying Hub" },
      {
        name: "description",
        content: "Action queue and operational progress for client portfolios.",
      },
      { property: "og:title", content: "Action queue | Media Buying Hub" },
      {
        property: "og:description",
        content: "Action queue and operational progress for client portfolios.",
      },
    ],
  }),
  beforeLoad: requireCapabilityAccess("operations.view"),
  component: OperationPage,
});
