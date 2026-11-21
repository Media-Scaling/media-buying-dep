import { createFileRoute } from "@tanstack/react-router";
import { SetupPage } from "@/features/operations";
import { requireCapabilityAccess } from "@/features/management/authorization";

export const Route = createFileRoute("/_authenticated/setup")({
  head: () => ({
    meta: [
      { title: "Assets | Media Buying Hub" },
      {
        name: "description",
        content:
          "Every client against the nine assets: intro deck, landing page, VSL, emails, ad creatives and more.",
      },
      { property: "og:title", content: "Assets | Media Buying Hub" },
      { property: "og:description", content: "Asset status of every client." },
    ],
  }),
  beforeLoad: requireCapabilityAccess("setup.view"),
  component: SetupPage,
});
