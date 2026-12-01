import assert from "node:assert/strict";
import { parseNumberInput } from "./numeric-input.ts";

assert.deepEqual(parseNumberInput("", { label: "Price" }), { ok: true, value: null });
assert.deepEqual(parseNumberInput("", { label: "Price", required: true }), {
  ok: false,
  error: "Price is required.",
});
assert.deepEqual(parseNumberInput("19.95", { label: "Price", required: true }), {
  ok: true,
  value: 19.95,
});
assert.deepEqual(parseNumberInput("1,234.56", { label: "Price", required: true }), {
  ok: true,
  value: 1234.56,
});
assert.deepEqual(parseNumberInput("12,345.67", { label: "Price", required: true }), {
  ok: true,
  value: 12345.67,
});
assert.deepEqual(parseNumberInput("1,234,567", { label: "Price", required: true }), {
  ok: true,
  value: 1234567,
});
assert.deepEqual(parseNumberInput("0.125", { label: "ROAS", required: true }), {
  ok: true,
  value: 0.125,
});
assert.equal(parseNumberInput("19abc", { label: "Price" }).ok, false);
// US only: "1,234" is one thousand two hundred thirty-four; European formats are rejected.
assert.deepEqual(parseNumberInput("1,234", { label: "Price" }), { ok: true, value: 1234 });
assert.deepEqual(parseNumberInput("$3,100.00", { label: "Spend" }), { ok: true, value: 3100 });
assert.deepEqual(parseNumberInput("12.5%", { label: "CTR" }), { ok: true, value: 12.5 });
assert.deepEqual(parseNumberInput("-1,234.56", { label: "Balance" }), {
  ok: true,
  value: -1234.56,
});
assert.deepEqual(parseNumberInput("1.234,56", { label: "Price" }), {
  ok: false,
  error: "Price must be a valid number, like 1,234.56.",
});
assert.equal(parseNumberInput("19,95", { label: "Price" }).ok, false);
assert.equal(parseNumberInput("12.345,67", { label: "Price" }).ok, false);
assert.equal(parseNumberInput("1,23", { label: "Price" }).ok, false);
assert.equal(parseNumberInput("1 234,56", { label: "Price" }).ok, false);
assert.equal(parseNumberInput("1.23.4", { label: "Price" }).ok, false);
assert.deepEqual(parseNumberInput("2.5", { label: "Orders", integer: true }), {
  ok: false,
  error: "Orders must be a whole number.",
});
assert.deepEqual(parseNumberInput("-1", { label: "Spend", min: 0 }), {
  ok: false,
  error: "Spend must be at least 0.",
});
assert.deepEqual(parseNumberInput("101", { label: "CTR", max: 100 }), {
  ok: false,
  error: "CTR must be at most 100.",
});

console.log("numeric input tests passed");
