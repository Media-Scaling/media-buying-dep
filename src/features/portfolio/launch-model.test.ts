import assert from "node:assert/strict";
import {
  businessMonth,
  businessWeek,
  compareByLaunch,
  daysBetween,
  formatLaunchDate,
  headerLaunchChip,
  isLaunchScheduled,
  launchStatusOf,
  listLaunchChip,
  matchesLaunchFilter,
  overdueLaunchText,
  toOverdueLaunch,
  type LaunchFields,
} from "./launch-model.ts";

// Monday, Dec 7, 2026 (business today in these tests).
const TODAY = "2026-12-07";

function row(overrides: Partial<LaunchFields> = {}): LaunchFields {
  return {
    expected_launch_date: null,
    launched_on: null,
    launch_status: "no_date",
    days_overdue: 0,
    ...overrides,
  };
}

const overdue = row({
  expected_launch_date: "2026-12-04",
  launch_status: "overdue",
  days_overdue: 3,
});
const dueToday = row({ expected_launch_date: "2026-12-07", launch_status: "on_track" });
const dueSoon = row({ expected_launch_date: "2026-12-10", launch_status: "on_track" });
const dueLater = row({ expected_launch_date: "2027-01-20", launch_status: "on_track" });
const launched = row({
  expected_launch_date: "2026-11-30",
  launched_on: "2026-12-02",
  launch_status: "launched",
});
const noDate = row();

// Status comes from the view; unknown values read as no date.
assert.equal(launchStatusOf(overdue), "overdue");
assert.equal(launchStatusOf(row({ launch_status: null })), "no_date");
assert.equal(launchStatusOf(row({ launch_status: "weird" })), "no_date");

// Dates.
assert.equal(daysBetween("2026-12-07", "2026-12-10"), 3);
assert.equal(daysBetween("2026-12-07", "2026-12-04"), -3);
assert.equal(daysBetween("2026-03-07", "2026-03-09"), 2, "DST change does not shift days");
assert.equal(formatLaunchDate("2026-12-04"), "Dec 4, 2026");
assert.equal(formatLaunchDate("2026-12-04", { withYear: false }), "Dec 4");
assert.equal(formatLaunchDate(null), null);
assert.equal(formatLaunchDate("12/04/2026"), null);

// Header chip: one per client.
assert.deepEqual(headerLaunchChip(overdue), {
  label: "Ads launch overdue by 3 days",
  tone: "amber",
});
assert.deepEqual(headerLaunchChip(row({ ...overdue, days_overdue: 1 })), {
  label: "Ads launch overdue by 1 day",
  tone: "amber",
});
assert.deepEqual(headerLaunchChip(dueLater), { label: "Ads launch Jan 20, 2027", tone: "blue" });
assert.deepEqual(headerLaunchChip(launched, TODAY), {
  label: "Ads live since Dec 2, 2026",
  tone: "green",
});
// 0025: launched_on may be in the future (ads scheduled to start later).
const scheduled = row({ launched_on: "2026-12-15", launch_status: "launched" });
assert.deepEqual(headerLaunchChip(scheduled, TODAY), {
  label: "Ads scheduled Dec 15, 2026",
  tone: "green",
});
assert.deepEqual(headerLaunchChip({ ...scheduled, launched_on: TODAY }, TODAY), {
  label: "Ads live since Dec 7, 2026",
  tone: "green",
});
assert.deepEqual(listLaunchChip(scheduled, TODAY), {
  label: "Ads scheduled Dec 15",
  tone: null,
  title: "Ads scheduled Dec 15, 2026",
});
assert.equal(isLaunchScheduled(scheduled, TODAY), true);
assert.equal(isLaunchScheduled(launched, TODAY), false);
assert.deepEqual(headerLaunchChip(noDate), { label: "No ads launch date", tone: "grey" });

// List chip (Today rows, Pipeline cards).
assert.equal(listLaunchChip(overdue, TODAY).label, "Overdue 3d");
assert.equal(listLaunchChip(overdue, TODAY).tone, "amber");
assert.equal(
  listLaunchChip(overdue, TODAY).title,
  "Ads launch overdue by 3 days (expected Dec 4, 2026)",
);
assert.equal(listLaunchChip(dueToday, TODAY).label, "Today");
assert.equal(listLaunchChip(dueSoon, TODAY).label, "In 3 days");
assert.equal(
  listLaunchChip(row({ ...dueSoon, expected_launch_date: "2026-12-08" }), TODAY).label,
  "In 1 day",
);
assert.equal(
  listLaunchChip(row({ ...dueSoon, expected_launch_date: "2027-01-06" }), TODAY).label,
  "In 30 days",
  "30 days out is still a countdown",
);
assert.equal(listLaunchChip(dueLater, TODAY).label, "Jan 20, 2027", "past 30 days: the date");
assert.equal(
  listLaunchChip(row({ ...dueSoon, expected_launch_date: "2026-12-31" }), "2026-11-01").label,
  "Dec 31",
  "same year: no year",
);
assert.equal(listLaunchChip(dueLater, TODAY).tone, "blue");
assert.deepEqual(listLaunchChip(noDate, TODAY), {
  label: "No date",
  tone: "grey",
  title: "No ads launch date",
});
assert.deepEqual(listLaunchChip(launched, TODAY), {
  label: "Ads live",
  tone: null,
  title: "Ads live since Dec 2, 2026",
});

// Week = Monday to Sunday; month = calendar month.
assert.deepEqual(businessWeek("2026-12-07"), { start: "2026-12-07", end: "2026-12-13" });
assert.deepEqual(businessWeek("2026-12-13"), { start: "2026-12-07", end: "2026-12-13" });
assert.deepEqual(businessWeek("2026-12-31"), { start: "2026-12-28", end: "2027-01-03" });
assert.deepEqual(businessMonth("2026-12-07"), { start: "2026-12-01", end: "2026-12-31" });
assert.deepEqual(businessMonth("2028-02-10"), { start: "2028-02-01", end: "2028-02-29" });

// Launch filter.
const all = { overdue, dueToday, dueSoon, dueLater, launched, noDate };
const matching = (filter: Parameters<typeof matchesLaunchFilter>[1], today = TODAY) =>
  Object.entries(all)
    .filter(([, value]) => matchesLaunchFilter(value, filter, today))
    .map(([name]) => name);
assert.deepEqual(matching(""), Object.keys(all));
assert.deepEqual(matching("overdue"), ["overdue"]);
assert.deepEqual(matching("no_date"), ["noDate"]);
assert.deepEqual(matching("this_week"), ["dueToday", "dueSoon"], "Dec 4 was last week");
assert.deepEqual(matching("this_month"), ["overdue", "dueToday", "dueSoon"]);
assert.deepEqual(
  matching("this_week", "2026-12-09"),
  ["dueToday", "dueSoon"],
  "a date that slipped earlier this week still counts",
);
assert.equal(
  matchesLaunchFilter(row({ ...launched, expected_launch_date: "2026-12-08" }), "this_week", TODAY),
  false,
  "launched clients never match the week or month",
);

// Sort: dated (earliest first, overdue leads), then launched, then no date.
const sorted = [noDate, launched, dueLater, dueSoon, overdue, dueToday].sort(compareByLaunch);
assert.deepEqual(sorted, [overdue, dueToday, dueSoon, dueLater, launched, noDate]);
assert.equal(compareByLaunch(noDate, row()), 0, "ties left to the caller");
assert.equal(compareByLaunch(launched, { ...launched, launched_on: "2026-11-01" }), 0);

// Bell items.
const bell = toOverdueLaunch({
  client_id: "c1",
  name: "Jane Doe",
  business: "Acme Dental",
  phase: "Build",
  expected_launch_date: "2026-12-04",
  days_overdue: 3,
});
assert.ok(bell);
assert.deepEqual(overdueLaunchText(bell, TODAY), {
  title: "Acme Dental ads launch is overdue by 3 days",
  body: "Expected ads launch Dec 4. Still in Build.",
});
assert.deepEqual(
  overdueLaunchText({ ...bell, business: "  ", days_overdue: 1, phase: "Go live" }, "2027-01-02"),
  {
    title: "Jane Doe ads launch is overdue by 1 day",
    body: "Expected ads launch Dec 4, 2026. Still in Go live.",
  },
);
assert.equal(
  toOverdueLaunch({
    client_id: null,
    name: null,
    business: null,
    phase: null,
    expected_launch_date: null,
    days_overdue: null,
  }),
  null,
);

console.log("launch-model tests passed");
