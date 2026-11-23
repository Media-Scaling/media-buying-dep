import assert from "node:assert/strict";
import { nextPeriodSearch, parsePeriodSearch, resolvePeriod } from "./period-search.ts";

// 15:00 UTC on Nov 23, 2026 is Nov 23 in New York.
const now = new Date("2026-11-23T15:00:00Z");

// Defaults: month to date vs the same days of the previous month.
assert.deepEqual(parsePeriodSearch({}), {});
const defaults = resolvePeriod({}, now);
assert.equal(defaults.period, "month_to_date");
assert.deepEqual(defaults.range, { from: "2026-11-01", to: "2026-11-23" });
assert.equal(defaults.comparePreset, "previous_period");
assert.deepEqual(defaults.compare, { from: "2026-10-01", to: "2026-10-23" });
assert.equal(defaults.partner, "");

// Invalid values fall back; defaults are not echoed back into the URL.
assert.deepEqual(
  parsePeriodSearch({ period: "decade", compare: "previous_period", partner: "x y" }),
  {},
);
assert.deepEqual(parsePeriodSearch({ period: "last_month", compare: "none" }), {
  period: "last_month",
  compare: "none",
});
assert.equal(resolvePeriod({ compare: "none" }, now).compare, null);

// Custom comparison keeps only real dates, and only while compare=custom.
assert.deepEqual(
  parsePeriodSearch({ compare: "custom", cmpFrom: "2026-09-01", cmpTo: "2026-02-30" }),
  { compare: "custom", cmpFrom: "2026-09-01" },
);
assert.deepEqual(parsePeriodSearch({ cmpFrom: "2026-09-01", cmpTo: "2026-09-23" }), {});
assert.equal(resolvePeriod({ compare: "custom", cmpFrom: "2026-09-01" }, now).compare, null);
assert.deepEqual(
  resolvePeriod({ compare: "custom", cmpFrom: "2026-09-01", cmpTo: "2026-09-23" }, now).compare,
  { from: "2026-09-01", to: "2026-09-23" },
);

// Last month vs the month before.
const lastMonth = resolvePeriod({ period: "last_month" }, now);
assert.deepEqual(lastMonth.range, { from: "2026-10-01", to: "2026-10-31" });
assert.deepEqual(lastMonth.compare, { from: "2026-09-01", to: "2026-09-30" });

// Filters are ids.
const uuid = "0b5f3c3e-8d7f-4c0e-9a51-2a9d1f1c2b3a";
assert.deepEqual(parsePeriodSearch({ partner: uuid, niche: "__none__" }), {
  partner: uuid,
  niche: "__none__",
});

// Updates merge, drop defaults and clear custom dates when leaving custom.
assert.deepEqual(nextPeriodSearch({ client: "abc" }, { period: "last_30_days" }), {
  client: "abc",
  period: "last_30_days",
});
assert.deepEqual(nextPeriodSearch({ period: "last_30_days" }, { period: "month_to_date" }), {});
assert.deepEqual(
  nextPeriodSearch(
    { compare: "custom", cmpFrom: "2026-09-01", cmpTo: "2026-09-23" },
    {
      compare: "previous_year",
    },
  ),
  { compare: "previous_year" },
);
assert.deepEqual(nextPeriodSearch({ partner: uuid }, { partner: "" }), {});

console.log("period-search tests passed");
