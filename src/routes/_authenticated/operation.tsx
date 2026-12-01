import { createFileRoute, redirect } from "@tanstack/react-router";

// The Queue was retired in C21: Today replaces it. Old links and bookmarks land there.
export const Route = createFileRoute("/_authenticated/operation")({
  beforeLoad: () => {
    throw redirect({ to: "/today", replace: true });
  },
  component: () => null,
});
