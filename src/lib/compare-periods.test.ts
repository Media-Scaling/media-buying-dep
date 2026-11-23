import assert from "node:assert/strict";
import {
  addDays,
  addMonths,
  comparisonRange,
  currentRange,
  isFullMonth,
  isValidRange,
  metricChange,
  rangeDays,
} from "./compare-periods.ts";

const range = (from: string, to: string) => ({ from, to });

// Current ranges on the business calendar (New York). 03:00 UTC on Nov 24 is still Nov 23 there.
const now = new Date("2026-11-24T03:00:00Z");
assert.deepEqual(currentRange("today", now), range("2026-11-23", "2026-11-23"));
assert.deepEqual(currentRange("yesterday", now), range("2026-11-22", "2026-11-22"));
assert.deepEqual(currentRange("last_7_days", now), range("2026-11-17", "2026-11-23"));
assert.deepEqual(currentRange("last_30_days", now), range("2026-10-25", "2026-11-23"));
assert.deepEqual(currentRange("month_to_date", now), range("2026-11-01", "2026-11-23"));
assert.deepEqual(currentRange("last_month", now), range("2026-10-01", "2026-10-31"));
assert.deepEqual(currentRange("year_to_date", now), range("2026-01-01", "2026-11-23"));
assert.deepEqual(
  currentRange("last_month", new Date("2026-01-15T12:00:00Z")),
  range("2025-12-01", "2025-12-31"),
);

// Previous period: month to date -> same days of the previous month
assert.deepEqual(
  comparisonRange(range("2026-11-01", "2026-11-23"), "previous_period"),
  range("2026-10-01", "2026-10-23"),
);
// ...clamped to the end of a shorter month
assert.deepEqual(
  comparisonRange(range("2026-03-01", "2026-03-30"), "previous_period"),
  range("2026-02-01", "2026-02-28"),
);
// Full month -> full previous month
assert.deepEqual(
  comparisonRange(range("2026-03-01", "2026-03-31"), "previous_period"),
  range("2026-02-01", "2026-02-28"),
);
assert.deepEqual(
  comparisonRange(range("2026-10-01", "2026-10-31"), "previous_period"),
  range("2026-09-01", "2026-09-30"),
);
// Any other range -> same length immediately before
assert.deepEqual(
  comparisonRange(range("2026-11-17", "2026-11-23"), "previous_period"),
  range("2026-11-10", "2026-11-16"),
);
assert.deepEqual(
  comparisonRange(range("2026-11-23", "2026-11-23"), "previous_period"),
  range("2026-11-22", "2026-11-22"),
);
assert.deepEqual(
  comparisonRange(range("2026-01-05", "2026-01-11"), "previous_period"),
  range("2025-12-29", "2026-01-04"),
);
// January month to date -> December
assert.deepEqual(
  comparisonRange(range("2027-01-01", "2027-01-10"), "previous_period"),
  range("2026-12-01", "2026-12-10"),
);

// Same period last year
assert.deepEqual(
  comparisonRange(range("2026-11-01", "2026-11-23"), "previous_year"),
  range("2025-11-01", "2025-11-23"),
);
assert.deepEqual(
  comparisonRange(range("2028-02-01", "2028-02-29"), "previous_year"),
  range("2027-02-01", "2027-02-28"),
);
assert.deepEqual(
  comparisonRange(range("2027-02-01", "2027-02-28"), "previous_year"),
  range("2026-02-01", "2026-02-28"),
);
assert.deepEqual(
  comparisonRange(range("2028-02-29", "2028-03-05"), "previous_year"),
  range("2027-02-28", "2027-03-05"),
);

// Previous full month
assert.deepEqual(
  comparisonRange(range("2026-11-01", "2026-11-23"), "previous_month"),
  range("2026-10-01", "2026-10-31"),
);
assert.deepEqual(
  comparisonRange(range("2026-03-10", "2026-04-05"), "previous_month"),
  range("2026-02-01", "2026-02-28"),
);

// Custom and none
assert.deepEqual(
  comparisonRange(range("2026-11-01", "2026-11-23"), "custom", range("2026-06-01", "2026-06-15")),
  range("2026-06-01", "2026-06-15"),
);
assert.equal(
  comparisonRange(range("2026-11-01", "2026-11-23"), "custom", range("2026-06-15", "2026-06-01")),
  null,
);
assert.equal(comparisonRange(range("2026-11-01", "2026-11-23"), "custom"), null);
assert.equal(comparisonRange(range("2026-11-01", "2026-11-23"), "none"), null);
assert.equal(comparisonRange(range("2026-11-23", "2026-11-01"), "previous_period"), null);

// Helpers
assert.equal(rangeDays(range("2026-11-01", "2026-11-23")), 23);
assert.equal(rangeDays(range("2026-03-01", "2026-03-31")), 31);
assert.equal(isValidRange(range("2026-02-30", "2026-03-01")), false);
assert.equal(isValidRange(range("2026-02-28", "2026-03-01")), true);
assert.equal(isFullMonth(range("2026-02-01", "2026-02-28")), true);
assert.equal(isFullMonth(range("2026-02-01", "2026-02-27")), false);
assert.equal(addDays("2026-03-01", -1), "2026-02-28");
assert.equal(addMonths("2026-03-31", -1), "2026-02-28");
assert.equal(addMonths("2026-12-15", 1), "2027-01-15");

// Change between periods
assert.deepEqual(metricChange(150, 100), { delta: 50, percent: 50 });
assert.deepEqual(metricChange(80, 100), { delta: -20, percent: -20 });
assert.deepEqual(metricChange(10, 0), { delta: 10, percent: null });
assert.deepEqual(metricChange(null, 100), { delta: null, percent: null });
assert.deepEqual(metricChange(1, 3), { delta: -2, percent: -66.7 });

console.log("compare periods tests passed");
