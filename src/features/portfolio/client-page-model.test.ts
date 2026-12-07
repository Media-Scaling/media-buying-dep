import assert from "node:assert/strict";
import {
  clientFieldUpdate,
  clientSectionFromSearch,
  monthFigures,
  parseClientLinks,
  stageMetaLine,
  stageTrackSteps,
  updatedAgo,
  type StageMetaInput,
} from "./client-page-model.ts";

// Tabs: current names, the pre-C14 names, and anything else.
assert.equal(clientSectionFromSearch("overview"), "overview");
assert.equal(clientSectionFromSearch("requirements"), "requirements");
assert.equal(clientSectionFromSearch("ad-tests"), "ad-tests");
assert.equal(clientSectionFromSearch("results"), "results");
assert.equal(clientSectionFromSearch("activity"), "activity");
assert.equal(clientSectionFromSearch("summary"), "overview");
assert.equal(clientSectionFromSearch("assets"), "requirements");
assert.equal(clientSectionFromSearch("performance"), "results");
assert.equal(clientSectionFromSearch("nope"), undefined);
assert.equal(clientSectionFromSearch(undefined), undefined);
assert.equal(clientSectionFromSearch(3), undefined);
assert.equal(clientSectionFromSearch("toString"), undefined);

// Stage track.
assert.deepEqual(
  stageTrackSteps("Approval").map((step) => step.state),
  ["done", "done", "current", "upcoming", "upcoming", "upcoming", "upcoming"],
);
assert.equal(stageTrackSteps("Onboarding")[0]?.state, "current");
assert.equal(stageTrackSteps("Scale")[6]?.state, "current");
assert.ok(stageTrackSteps("Paused").every((step) => step.state === "upcoming"));
assert.equal(stageTrackSteps("Paused").length, 7);

// Relative update.
assert.equal(updatedAgo(0), "today");
assert.equal(updatedAgo(-1), "today");
assert.equal(updatedAgo(1), "yesterday");
assert.equal(updatedAgo(4), "4 days ago");
assert.equal(updatedAgo(null), null);

// Meta line.
const meta = (overrides: Partial<StageMetaInput> = {}): StageMetaInput => ({
  phase: "Build",
  stage_requirements_done: 2,
  stage_requirements_total: 4,
  days_in_stage: 11,
  days_since_update: 0,
  ...overrides,
});
assert.equal(
  stageMetaLine(meta()),
  "Build · 2 of 4 approved · in this stage for 11 days · updated today",
);
assert.equal(
  stageMetaLine(meta({ days_in_stage: 1, days_since_update: 3 })),
  "Build · 2 of 4 approved · in this stage for 1 day · updated 3 days ago",
);
assert.equal(
  stageMetaLine(
    meta({ phase: "Go live", stage_requirements_total: 0, stage_requirements_done: 0 }),
  ),
  "Go live · moves manually · in this stage for 11 days · updated today",
);
assert.equal(
  stageMetaLine(meta({ days_in_stage: null })),
  "Build · 2 of 4 approved · updated today",
);
assert.equal(
  stageMetaLine(meta({ phase: "Paused", stage_requirements_total: 0, days_since_update: 1 })),
  "Paused · updated yesterday",
);

// This month.
assert.deepEqual(
  monthFigures({ mtd_spend: 3100, mtd_revenue: 14000, mtd_roas: 4.516, mtd_sales: 4 }).map(
    (figure) => [figure.label, figure.value],
  ),
  [
    ["Ad spend", "$3,100"],
    ["Revenue", "$14,000"],
    ["ROAS", "4.52x"],
    ["Sales", "4"],
  ],
);
assert.deepEqual(
  monthFigures({ mtd_spend: null, mtd_revenue: null, mtd_roas: null, mtd_sales: 0 }).map(
    (figure) => figure.value,
  ),
  ["—", "—", "—", "0"],
);
assert.ok(monthFigures(undefined).every((figure) => figure.value === "—"));

// Links.
assert.deepEqual(
  parseClientLinks(
    "Drive folder: https://drive.google.com/x\n\n https://www.notion.so/page \nFunnel - example.com/vsl\nAsk Erick for the deck",
  ),
  [
    { label: "Drive folder", href: "https://drive.google.com/x" },
    { label: "notion.so", href: "https://www.notion.so/page" },
    { label: "Funnel", href: "https://example.com/vsl" },
    { label: "Ask Erick for the deck", href: null },
  ],
);
assert.deepEqual(parseClientLinks(null), []);
assert.deepEqual(parseClientLinks("(see https://a.com/b)."), [
  { label: "(see", href: "https://a.com/b" },
]);

// Single-field saves.
assert.deepEqual(clientFieldUpdate("name", "  Jane  "), { ok: true, payload: { name: "Jane" } });
assert.equal(clientFieldUpdate("name", "   ").ok, false);
assert.deepEqual(clientFieldUpdate("business", " "), { ok: true, payload: { business: null } });
assert.deepEqual(clientFieldUpdate("ticket", "$5,000.00"), {
  ok: true,
  payload: { ticket: 5000 },
});
assert.deepEqual(clientFieldUpdate("monthly_ad_budget", ""), {
  ok: true,
  payload: { monthly_ad_budget: null },
});
assert.equal(clientFieldUpdate("ticket", "5.000,00").ok, false);
assert.equal(clientFieldUpdate("ticket", "-5").ok, false);
assert.deepEqual(clientFieldUpdate("offer", "VSS"), { ok: true, payload: { offer: "VSS" } });
assert.deepEqual(clientFieldUpdate("offer", ""), { ok: true, payload: { offer: null } });
assert.equal(clientFieldUpdate("offer", "XSS").ok, false);
assert.deepEqual(clientFieldUpdate("phase", "Go live"), {
  ok: true,
  payload: { phase: "Go live" },
});
assert.equal(clientFieldUpdate("phase", "").ok, false);
assert.equal(clientFieldUpdate("status_id", "").ok, false);
assert.deepEqual(clientFieldUpdate("niche_id", ""), { ok: true, payload: { niche_id: null } });
assert.deepEqual(clientFieldUpdate("crm_id", "crm-1"), { ok: true, payload: { crm_id: "crm-1" } });
assert.deepEqual(clientFieldUpdate("onboarding_form", "Sent"), {
  ok: true,
  payload: { onboarding_form: "Sent" },
});
assert.deepEqual(clientFieldUpdate("links", "  a.com/x\nb.com/y \n"), {
  ok: true,
  payload: { links: "a.com/x\nb.com/y" },
});

// Launch dates (0024/0025): date input values, empty clears, DB range checked first.
assert.deepEqual(clientFieldUpdate("expected_launch_date", "2026-12-04"), {
  ok: true,
  payload: { expected_launch_date: "2026-12-04" },
});
assert.deepEqual(clientFieldUpdate("expected_launch_date", ""), {
  ok: true,
  payload: { expected_launch_date: null },
});
assert.deepEqual(clientFieldUpdate("expected_launch_date", "2019-12-31"), {
  ok: false,
  error: "The expected launch date must be between 2020-01-01 and 2099-12-31.",
});
assert.equal(clientFieldUpdate("expected_launch_date", "2026-02-30").ok, false);
assert.equal(clientFieldUpdate("expected_launch_date", "12/04/2026").ok, false);
assert.deepEqual(clientFieldUpdate("launched_on", "2027-01-15"), {
  ok: true,
  payload: { launched_on: "2027-01-15" },
});
assert.deepEqual(clientFieldUpdate("launched_on", " "), {
  ok: true,
  payload: { launched_on: null },
});
assert.equal(clientFieldUpdate("launched_on", "2100-01-01").ok, false);

console.log("client-page-model: ok");
