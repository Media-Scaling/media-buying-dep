import { createFileRoute } from "@tanstack/react-router";
import { SetupPage } from "@/features/operations";
import { requireCapabilityAccess } from "@/features/management/authorization";

export const Route = createFileRoute("/_authenticated/setup")({
  head: () => ({
    meta: [
      { title: "Setup | Media Buying Hub" },
      {
        name: "description",
        content:
          "Every client against the ten setup steps: Shopify, domain, Stripe, ad account, pixel, CAPI and more.",
      },
      { property: "og:title", content: "Setup | Media Buying Hub" },
      { property: "og:description", content: "Setup status of every client, step by step." },
    ],
  }),
  beforeLoad: requireCapabilityAccess("setup.view"),
  component: SetupPage,
});
