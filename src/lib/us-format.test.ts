import assert from "node:assert/strict";
import {
  formatDateTyping,
  formatIntegerTyping,
  formatMoneyBlur,
  formatMoneyTyping,
  formatPercentTyping,
  formatUsDate,
  formatUsDateRange,
  formatUsInteger,
  formatUsMoney,
  formatWithCaret,
  normalizeUsNumber,
  parseUsDate,
  parseUsNumber,
} from "./us-format.ts";

// Money while typing
assert.equal(formatMoneyTyping(""), "");
assert.equal(formatMoneyTyping("$"), "");
assert.equal(formatMoneyTyping("3"), "$3");
assert.equal(formatMoneyTyping("3100"), "$3,100");
assert.equal(formatMoneyTyping("$3,1000"), "$31,000");
assert.equal(formatMoneyTyping("3100."), "$3,100.");
assert.equal(formatMoneyTyping("3100.5"), "$3,100.5");
assert.equal(formatMoneyTyping("3100.567"), "$3,100.56");
assert.equal(formatMoneyTyping("1.2.3"), "$1.23");
assert.equal(formatMoneyTyping("."), "$.");
assert.equal(formatMoneyTyping("0.5"), "$0.5");
assert.equal(formatMoneyTyping("007"), "$7");
assert.equal(formatMoneyTyping("1234567.89"), "$1,234,567.89");
assert.equal(formatMoneyTyping("abc"), "");

// Money on blur
assert.equal(formatMoneyBlur("$3,100"), "$3,100.00");
assert.equal(formatMoneyBlur("$3,100.5"), "$3,100.50");
assert.equal(formatMoneyBlur("$."), "$.");
assert.equal(formatMoneyBlur(""), "");
assert.equal(formatUsMoney(0), "$0.00");
assert.equal(formatUsMoney(1234567.891), "$1,234,567.89");

// Integers and percents while typing
assert.equal(formatIntegerTyping("1200"), "1,200");
assert.equal(formatIntegerTyping("1,2000"), "12,000");
assert.equal(formatIntegerTyping("1200.75"), "1,200");
assert.equal(formatIntegerTyping("0012"), "12");
assert.equal(formatIntegerTyping("0"), "0");
assert.equal(formatIntegerTyping("x"), "");
assert.equal(formatUsInteger(85000), "85,000");
assert.equal(formatPercentTyping("12.5"), "12.5%");
assert.equal(formatPercentTyping("12.5%6"), "12.56%");
assert.equal(formatPercentTyping("%"), "");

// Parsing back is exact and US only
assert.equal(normalizeUsNumber("$3,100.00"), "3100.00");
assert.equal(normalizeUsNumber("1,234,567"), "1234567");
assert.equal(normalizeUsNumber("12.5%"), "12.5");
assert.equal(normalizeUsNumber(".5"), "0.5");
assert.equal(normalizeUsNumber("12."), "12");
assert.equal(normalizeUsNumber("-$5"), "-5");
assert.equal(normalizeUsNumber("1.234,56"), null);
assert.equal(normalizeUsNumber("1,23"), null);
assert.equal(normalizeUsNumber("12,3456"), null);
assert.equal(normalizeUsNumber("1 234"), null);
assert.equal(normalizeUsNumber("$"), null);
assert.equal(normalizeUsNumber("."), null);
assert.equal(parseUsNumber("$3,100.00"), 3100);
assert.equal(parseUsNumber("$0.10"), 0.1);
assert.equal(parseUsNumber("85,000"), 85000);
assert.equal(parseUsNumber(""), null);
assert.equal(parseUsNumber("abc"), null);
// Round trip: what the typing format shows parses to the typed number.
for (const typed of ["3100.5", "1234567.89", "0.01", "42"]) {
  assert.equal(parseUsNumber(formatMoneyTyping(typed)), Number(typed));
  assert.equal(parseUsNumber(formatMoneyBlur(formatMoneyTyping(typed))), Number(typed));
}

// Dates while typing
assert.equal(formatDateTyping(""), "");
assert.equal(formatDateTyping("1"), "1");
assert.equal(formatDateTyping("11"), "11");
assert.equal(formatDateTyping("11/"), "11/");
assert.equal(formatDateTyping("112"), "11/2");
assert.equal(formatDateTyping("1120"), "11/20");
assert.equal(formatDateTyping("11202026"), "11/20/2026");
assert.equal(formatDateTyping("112020261"), "11/20/2026");
assert.equal(formatDateTyping("1/5/2026"), "01/05/2026");
assert.equal(formatDateTyping("1/"), "01/");
assert.equal(formatDateTyping("/"), "");
assert.equal(formatDateTyping("2026-11-20"), "11/20/2026");
assert.equal(formatDateTyping("11-20-2026"), "11/20/2026");

// Dates parsed back
assert.equal(parseUsDate("11/20/2026"), "2026-11-20");
assert.equal(parseUsDate("1/5/2026"), "2026-01-05");
assert.equal(parseUsDate("02/29/2028"), "2028-02-29");
assert.equal(parseUsDate("02/29/2026"), null);
assert.equal(parseUsDate("13/01/2026"), null);
assert.equal(parseUsDate("11/31/2026"), null);
assert.equal(parseUsDate("11/20/0202"), null);
assert.equal(parseUsDate("11/20"), null);
assert.equal(parseUsDate("2026-11-20"), null);
assert.equal(formatUsDate("2026-01-05"), "01/05/2026");

// Ranges
assert.equal(formatUsDateRange("2026-11-01", "2026-11-30"), "Nov 1–30, 2026");
assert.equal(formatUsDateRange("2026-11-10", "2026-11-16", { withYear: false }), "Nov 10–16");
assert.equal(formatUsDateRange("2026-11-10", "2026-11-10"), "Nov 10, 2026");
assert.equal(formatUsDateRange("2026-11-10", "2026-11-10", { withYear: false }), "Nov 10");
assert.equal(formatUsDateRange("2026-10-28", "2026-11-03"), "Oct 28 – Nov 3, 2026");
assert.equal(formatUsDateRange("2025-12-28", "2026-01-03"), "Dec 28, 2025 – Jan 3, 2026");
assert.equal(
  formatUsDateRange("2025-12-28", "2026-01-03", { withYear: false }),
  "Dec 28, 2025 – Jan 3, 2026",
);

// Caret: stays after the digit just typed when separators move
assert.deepEqual(formatWithCaret("1200", 4, formatIntegerTyping), { value: "1,200", caret: 5 });
assert.deepEqual(formatWithCaret("1,2500", 4, formatIntegerTyping), { value: "12,500", caret: 4 });
assert.deepEqual(formatWithCaret("3", 1, formatMoneyTyping), { value: "$3", caret: 2 });
assert.deepEqual(formatWithCaret("$3,1000", 7, formatMoneyTyping), {
  value: "$31,000",
  caret: 7,
});
assert.deepEqual(formatWithCaret("", 0, formatMoneyTyping), { value: "", caret: 0 });
assert.deepEqual(formatWithCaret("1/", 2, formatDateTyping, { anchor: "end" }), {
  value: "01/",
  caret: 3,
});
assert.deepEqual(formatWithCaret("112", 3, formatDateTyping, { anchor: "end" }), {
  value: "11/2",
  caret: 4,
});
assert.deepEqual(formatWithCaret("01/5/", 5, formatDateTyping, { anchor: "end" }), {
  value: "01/05/",
  caret: 6,
});

console.log("us format tests passed");
