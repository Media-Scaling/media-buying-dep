import assert from "node:assert/strict";
import { periodCoverage } from "./performance-model.ts";
import {
  dashboardCoverageText,
  describeChange,
  describeCountChange,
  formatDayLabel,
  formatMetricValue,
  formatRangeLabel,
  funnelBarScale,
} from "./period-display.ts";

const range = (from: string, to: string) => ({ from, to });

// Range labels.
assert.equal(formatDayLabel("2026-10-23"), "Oct 23");
assert.equal(formatDayLabel("2025-10-23", 2026), "Oct 23, 2025");
assert.equal(formatRangeLabel(range("2026-10-01", "2026-10-23"), 2026), "Oct 1 to 23");
assert.equal(formatRangeLabel(range("2026-10-01", "2026-10-31"), 2026), "October 2026");
assert.equal(formatRangeLabel(range("2026-02-01", "2026-02-28"), 2026), "February 2026");
assert.equal(formatRangeLabel(range("2026-10-28", "2026-11-03"), 2026), "Oct 28 to Nov 3");
assert.equal(formatRangeLabel(range("2025-11-01", "2025-11-23"), 2026), "Nov 1 to 23, 2025");
assert.equal(
  formatRangeLabel(range("2025-12-28", "2026-01-03"), 2026),
  "Dec 28, 2025 to Jan 3, 2026",
);
assert.equal(formatRangeLabel(range("2026-11-23", "2026-11-23"), 2026), "Nov 23");

// Changes: counts and money in percent, colored by direction.
assert.deepEqual(describeChange({ current: 112, previous: 100, format: "number", better: "up" }), {
  text: "▲ 12%",
  tone: "positive",
  spoken: "up 12%",
});
assert.equal(
  describeChange({ current: 95, previous: 100, format: "money", better: "down" }).tone,
  "positive",
);
assert.equal(
  describeChange({ current: 105, previous: 100, format: "money", better: "down" }).tone,
  "negative",
);
assert.equal(
  describeChange({ current: 109, previous: 100, format: "money", better: "neutral" }).tone,
  "neutral",
);
assert.equal(
  describeChange({ current: 101.5, previous: 100, format: "number", better: "up" }).text,
  "▲ 1.5%",
);
// Previous 0: absolute change instead of an infinite percent.
assert.equal(
  describeChange({ current: 5, previous: 0, format: "number", better: "up" }).text,
  "▲ 5",
);
// Percent metrics in points, ROAS in x.
assert.equal(
  describeChange({ current: 71, previous: 68.9, format: "percent", better: "up" }).text,
  "▲ 2.1 pts",
);
assert.equal(
  describeChange({ current: 3.4, previous: 3, format: "ratio", better: "up" }).text,
  "▲ 0.40x",
);
assert.equal(
  describeChange({ current: 10, previous: 10, format: "number", better: "up" }).text,
  "No change",
);
assert.deepEqual(describeChange({ current: 10, previous: null, format: "number", better: "up" }), {
  text: "—",
  tone: "none",
  spoken: "no comparison",
});

// Values.
assert.equal(formatMetricValue(null, "money"), "—");
assert.equal(formatMetricValue(18400, "money"), "$18,400");
assert.equal(formatMetricValue(57.14, "money"), "$57.14");
assert.equal(formatMetricValue(71, "percent"), "71%");
assert.equal(formatMetricValue(3.4, "ratio"), "3.40x");
assert.equal(formatMetricValue(4820, "number"), "4,820");

// Client count changes are absolute.
assert.deepEqual(describeCountChange(9, 7), { text: "+2", tone: "positive", spoken: "up 2" });
assert.deepEqual(describeCountChange(6, 7), { text: "−1", tone: "negative", spoken: "down 1" });
assert.equal(describeCountChange(3, 3).text, "No change");
// No history for the comparison day: no change, not "+3".
assert.deepEqual(describeCountChange(3, null), {
  text: "—",
  tone: "none",
  spoken: "no comparison",
});

// Dashboard coverage line.
const coverage = (input: Partial<Parameters<typeof periodCoverage>[0]>) =>
  periodCoverage({
    days: 30,
    coveredDays: 30,
    clientsInScope: 9,
    clientsWithData: 2,
    coveredClientDays: 60,
    ...input,
  });
assert.deepEqual(dashboardCoverageText({ reportCount: 4, coverage: coverage({}) }), {
  summary: "Based on 4 reports from 2 of 9 clients.",
  partial: null,
});
assert.equal(
  dashboardCoverageText({ reportCount: 4, coverage: coverage({}), fromMeta: true }).summary,
  "Based on 4 reports and Meta data from 2 of 9 clients.",
);
assert.equal(
  dashboardCoverageText({ reportCount: 0, coverage: coverage({}) }).summary,
  "Based on Meta data from 2 of 9 clients.",
);
assert.deepEqual(
  dashboardCoverageText({
    reportCount: 1,
    coverage: coverage({ clientsInScope: 1, clientsWithData: 1, coveredClientDays: 30 }),
  }).summary,
  "Based on 1 report from 1 of 1 client.",
);
assert.equal(
  dashboardCoverageText({ reportCount: 3, coverage: coverage({ coveredDays: 12 }) }).partial,
  "12 of 30 days reported. Totals may be understated.",
);
assert.equal(
  dashboardCoverageText({ reportCount: 3, coverage: coverage({ coveredClientDays: 45 }) }).partial,
  "45 of 60 client days reported. Totals may be understated.",
);
assert.deepEqual(
  dashboardCoverageText({
    reportCount: 0,
    coverage: coverage({ coveredDays: 0, clientsWithData: 0, coveredClientDays: 0 }),
  }),
  { summary: "No reports in this period yet.", partial: null },
);

// Bar scale.
assert.equal(funnelBarScale(100, 100), 1);
assert.equal(funnelBarScale(0, 100), 0);
assert.equal(funnelBarScale(null, 100), 0);
assert.ok(funnelBarScale(16, 4820) > 0.05 && funnelBarScale(16, 4820) < 0.15);

console.log("period-display tests passed");
