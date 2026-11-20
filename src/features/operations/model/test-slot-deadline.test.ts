import assert from "node:assert/strict";
import {
  lastLaunchDate,
  nextLaunchDeadline,
  slotIsDueSoon,
  slotIsOverdue,
  testSlotDeadline,
} from "./test-slot.ts";

const baseSlot = {
  product: "Example product",
  funnel_url: null,
  tech_qa_status: "In progress" as const,
  test_started_at: null,
  funnel_deadline: "2000-01-01",
  full_launch_deadline: "2000-01-02",
};

assert.equal(
  testSlotDeadline(baseSlot),
  "2000-01-01",
  "funnel_deadline is the canonical launch deadline, same as the database views",
);
assert.equal(slotIsOverdue(baseSlot), true, "an unfinished slot with a past deadline is overdue");
assert.equal(
  slotIsOverdue({ ...baseSlot, test_started_at: "2000-01-01" }),
  false,
  "a slot with an actual launch date is not overdue",
);
assert.equal(
  slotIsOverdue({ ...baseSlot, product: "" }),
  false,
  "an empty placeholder does not count as an overdue test slot",
);
assert.equal(
  slotIsDueSoon({
    ...baseSlot,
    funnel_deadline: new Date().toISOString().slice(0, 10),
    full_launch_deadline: new Date().toISOString().slice(0, 10),
  }),
  true,
  "a slot due today is included in the next-seven-days count",
);

console.log("test-slot deadline tests passed");

// Shared launch dates: the next deadline ignores launched slots; the last launch
// date ignores future dates. Same rules as the database summary view.
const launched = { ...baseSlot, test_started_at: "2000-01-03", funnel_deadline: "1999-12-01" };
const futureLaunch = { ...baseSlot, test_started_at: "2999-01-01", funnel_deadline: "2000-02-01" };
assert.equal(nextLaunchDeadline([launched, futureLaunch, baseSlot]), "2000-01-01");
assert.equal(nextLaunchDeadline([launched]), null);
assert.equal(lastLaunchDate([launched, futureLaunch, baseSlot]), "2000-01-03");
assert.equal(lastLaunchDate([baseSlot]), null);
