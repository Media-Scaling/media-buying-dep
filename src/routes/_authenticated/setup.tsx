import { createFileRoute } from "@tanstack/react-router";
import { SetupPage } from "@/features/operations";
import { requireCapabilityAccess } from "@/features/management/authorization";

export const Route = createFileRoute("/_authenticated/setup")({
  head: () => ({
    meta: [
      { title: "Requirements | Media Buying Hub" },
      {
        name: "description",
        content: "Every client against the requirements of each delivery stage.",
      },
      { property: "og:title", content: "Requirements | Media Buying Hub" },
      { property: "og:description", content: "Requirement status of every client." },
    ],
  }),
  beforeLoad: requireCapabilityAccess("setup.view"),
  component: SetupPage,
});
