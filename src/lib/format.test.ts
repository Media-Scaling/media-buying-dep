import assert from "node:assert/strict";
import {
  formatCurrency,
  formatDate,
  formatDateTime,
  formatDecimal,
  formatInteger,
  formatMonthPeriod,
  formatPercentage,
  formatRoasValue,
} from "./format.ts";

assert.equal(formatCurrency(1234.5, "USD"), "$1,234.50");
assert.equal(formatCurrency(1234.5, "BRL"), "R$1,234.50");
assert.equal(formatCurrency(-12.5, "EUR"), "-€12.50");
assert.equal(formatCurrency(null, "USD"), "—");
assert.equal(formatCurrency(Number.NaN, "USD"), "—");
assert.equal(formatCurrency(10, "INVALID"), "—");

assert.equal(formatDecimal(1234.567), "1,234.57");
assert.equal(formatInteger(1234), "1,234");
assert.equal(formatPercentage(12.345), "12.35%");
assert.equal(formatRoasValue(3), "3.00x");
assert.equal(formatRoasValue(Number.POSITIVE_INFINITY), "∞");

assert.equal(formatDate("2026-09-22"), "9/22/2026");
assert.equal(formatDate("2026-02-30"), "—");
assert.equal(formatDate("not-a-date"), "—");
assert.equal(formatDateTime("not-a-date"), "—");
assert.equal(formatMonthPeriod("2026-09-01"), "Sep 2026");
assert.equal(formatMonthPeriod("2026-09"), "—");

console.log("format tests passed");
