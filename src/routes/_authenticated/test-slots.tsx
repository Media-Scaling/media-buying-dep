import { createFileRoute } from "@tanstack/react-router";
import { TestSlotsPage } from "@/features/operations";
import { requireCapabilityAccess } from "@/features/management/authorization";

type AdTestsSearch = { test?: string };

export const Route = createFileRoute("/_authenticated/test-slots")({
  head: () => ({
    meta: [
      { title: "Ad Tests | Media Buying Hub" },
      {
        name: "description",
        content: "Reusable ad test ideas and their runs for each client.",
      },
      { property: "og:title", content: "Ad Tests | Media Buying Hub" },
      { property: "og:description", content: "Ad tests across all clients." },
    ],
  }),
  beforeLoad: requireCapabilityAccess("test_slots.view"),
  // ?test=<id> opens that test's runs (global search).
  validateSearch: (search: Record<string, unknown>): AdTestsSearch =>
    typeof search["test"] === "string" && search["test"] ? { test: search["test"] } : {},
  component: AdTestsRoute,
});

function AdTestsRoute() {
  const { test } = Route.useSearch();
  return <TestSlotsPage openTestId={test} />;
}
