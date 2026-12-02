import { QueryClient } from "@tanstack/react-query";
import { createRouter } from "@tanstack/react-router";
import { routeTree } from "./routeTree.gen";

export const getRouter = () => {
  // Data stays fresh for 30s across screens (C22). Writes still refresh at once:
  // invalidateAfterWrite and the realtime sync invalidate the affected queries.
  const queryClient = new QueryClient({
    defaultOptions: { queries: { staleTime: 30_000 } },
  });

  const router = createRouter({
    routeTree,
    context: { queryClient },
    scrollRestoration: true,
    // Hovering or focusing a link runs the target route's loader, which
    // prefetches its data (C22, see features/route-prefetch.ts).
    defaultPreload: "intent",
    defaultPreloadStaleTime: 0,
  });

  return router;
};
