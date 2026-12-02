import { createFileRoute } from "@tanstack/react-router";
import { requireCapabilityAccess } from "@/features/management/authorization";
import { TodayScreen } from "@/features/portfolio/components/today-screen";
import { prefetchToday } from "@/features/route-prefetch";

export const Route = createFileRoute("/_authenticated/today")({
  head: () => ({
    meta: [
      { title: "Today | Media Buying Hub" },
      {
        name: "description",
        content:
          "Daily management: every client with its stage, progress, open requirements, days in stage and last update.",
      },
      { property: "og:title", content: "Today | Media Buying Hub" },
      { property: "og:description", content: "Every client and what is open now." },
    ],
  }),
  beforeLoad: requireCapabilityAccess("portfolio.view"),
  // Starts the screen's queries on hover or navigation; never waits (C22).
  loader: ({ context }) => prefetchToday(context.queryClient),
  component: TodayScreen,
});
