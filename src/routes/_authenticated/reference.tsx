import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/_authenticated/reference")({
  head: () => ({
    meta: [
      { title: "Quick reference | Media Buying Hub" },
      { name: "description", content: "Verdict criteria, contract rules, escalation, and who to tag on the team." },
      { property: "og:title", content: "Quick reference | Media Buying Hub" },
      { property: "og:description", content: "Verdict criteria, contract rules and escalation." },
    ],
  }),
  component: ReferencePage,
});

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="rounded-lg border border-border bg-card p-5">
      <h2 className="text-sm font-semibold uppercase tracking-wide text-muted-foreground">{title}</h2>
      <div className="mt-3 space-y-3 text-sm leading-relaxed">{children}</div>
    </section>
  );
}

function ReferencePage() {
  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-semibold tracking-tight">Quick reference</h1>
        <p className="text-sm text-muted-foreground">Process rules for reference during operations.</p>
      </div>

      <Section title="Verdict criteria">
        <p>
          <strong>SCALE</strong> — profitable within the $200-400 spend / 3-10 day window → raise budget from $50 to $100, then
          +20% every 24-48h.
        </p>
        <p>
          <strong>KILL</strong> — ~$300 spent, ~0 sales, ATC &lt; 5-6% → switch product/funnel in the same market.
        </p>
        <p>
          <strong>OPTIMIZE</strong> — break-even or sales lagging → adjust creative/offer and run longer.
        </p>
      </Section>

      <Section title="Contract rules">
        <p>Profitable campaign = ROAS ≥ 2x for 10 consecutive days, minimum $50/day.</p>
        <p>Refund guarantee = $50/day × 90 active days, minimum $4,500 total invested.</p>
      </Section>

      <Section title="Escalation rule">
        <p>
          Any refund request / lawyer threat, client losing confidence, strategic objection, strategy change, or any
          uncertainty → align with Nik privately first, <strong>never in the client channel</strong>.
        </p>
      </Section>

      <Section title="Who to tag">
        <ul className="list-inside list-disc space-y-1">
          <li>
            <strong>Nik</strong> — strategy and escalations
          </li>
          <li>
            <strong>Inam</strong> — pages
          </li>
          <li>
            <strong>Sherry</strong> — domains, tracking/pixel/CAPI, restricted accounts
          </li>
          <li>
            <strong>Muhammad</strong> — supplier and disputes
          </li>
          <li>
            <strong>Chris</strong> — asset sharing
          </li>
        </ul>
      </Section>
    </div>
  );
}
