import { createFileRoute } from "@tanstack/react-router";
import { TestSlotsPage } from "@/features/operations";
import { requireCapabilityAccess } from "@/features/management/authorization";

export const Route = createFileRoute("/_authenticated/test-slots")({
  head: () => ({
    meta: [
      { title: "Ad Tests | Media Buying Hub" },
      {
        name: "description",
        content: "Ad idea bank and ad tests by awareness level, for every client.",
      },
      { property: "og:title", content: "Ad Tests | Media Buying Hub" },
      { property: "og:description", content: "Ad tests across all clients." },
    ],
  }),
  beforeLoad: requireCapabilityAccess("test_slots.view"),
  component: TestSlotsPage,
});
