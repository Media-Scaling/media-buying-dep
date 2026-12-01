import { createFileRoute } from "@tanstack/react-router";
import { OperationPage } from "@/features/operations";
import { requireCapabilityAccess } from "@/features/management/authorization";

export const Route = createFileRoute("/_authenticated/operation")({
  head: () => ({
    meta: [
      { title: "Queue | Media Buying Hub" },
      {
        name: "description",
        content: "Queue and operational progress for client portfolios.",
      },
      { property: "og:title", content: "Queue | Media Buying Hub" },
      {
        property: "og:description",
        content: "Queue and operational progress for client portfolios.",
      },
    ],
  }),
  beforeLoad: requireCapabilityAccess("operations.view"),
  component: OperationPage,
});
