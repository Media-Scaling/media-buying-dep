import { createFileRoute } from "@tanstack/react-router";
import { TestSlotsPage } from "@/features/operations";
import { requireCapabilityAccess } from "@/features/management/authorization";

export const Route = createFileRoute("/_authenticated/test-slots")({
  head: () => ({
    meta: [
      { title: "Test Slots | Media Buying Hub" },
      {
        name: "description",
        content: "Product test slot tracker — replica of the Account Manager Master Tracker sheet.",
      },
      { property: "og:title", content: "Test Slots | Media Buying Hub" },
      { property: "og:description", content: "Product test slot tracker across all clients." },
    ],
  }),
  beforeLoad: requireCapabilityAccess("test_slots.view"),
  component: TestSlotsPage,
});
