import { isDateValue } from "./compare-periods.ts";

/**
 * US formats for typed inputs (the Hub is US only): money "$3,100.00", counts
 * "1,200", percents "12.5%" and dates "MM/DD/YYYY". The `*Typing` helpers
 * reformat what the user typed on every keystroke; `parseUsNumber` and
 * `parseUsDate` read the values back exactly. Pure functions, no DOM.
 */

const MONTHS_SHORT = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];

function groupThousands(digits: string) {
  return digits.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}

/** Digits before the first dot and up to `maxDecimals` digits after it. */
function typedParts(raw: string, maxDecimals: number) {
  let integer = "";
  let fraction: string | null = null;
  for (const char of raw) {
    if (char >= "0" && char <= "9") {
      if (fraction === null) integer += char;
      else if (fraction.length < maxDecimals) fraction += char;
    } else if (char === "." && fraction === null) {
      if (maxDecimals === 0) break;
      fraction = "";
    }
  }
  return { integer: integer.replace(/^0+(?=\d)/, ""), fraction };
}

/** "3100.5" -> "$3,100.5" while typing: thousands separators, at most 2 decimals. */
export function formatMoneyTyping(raw: string) {
  const { integer, fraction } = typedParts(raw, 2);
  if (!integer && fraction === null) return "";
  return `$${groupThousands(integer)}${fraction === null ? "" : `.${fraction}`}`;
}

/** "1200" -> "1,200" while typing; anything after a dot is dropped. */
export function formatIntegerTyping(raw: string) {
  return groupThousands(typedParts(raw, 0).integer);
}

/** "12.5" -> "12.5%" while typing, at most 2 decimals. */
export function formatPercentTyping(raw: string) {
  const { integer, fraction } = typedParts(raw, 2);
  if (!integer && fraction === null) return "";
  return `${groupThousands(integer)}${fraction === null ? "" : `.${fraction}`}%`;
}

/**
 * The plain number ("-1234.5") in a US-formatted string, or null when the
 * string is not one. Accepts an optional sign, "$" prefix, "%" suffix,
 * thousands commas in the right places ("1,234,567") and a dot for decimals
 * (".5" and "12." are fine). European "1.234,56" is rejected.
 */
export function normalizeUsNumber(raw: string) {
  const match = /^([+-]?)\$?((?:\d{1,3}(?:,\d{3})+|\d*)(?:\.\d*)?)%?$/.exec(raw.trim());
  if (!match) return null;
  const sign = match[1] ?? "";
  const body = (match[2] ?? "").replace(/,/g, "");
  if (!/\d/.test(body)) return null;
  const [integer = "", fraction = ""] = body.split(".");
  return `${sign}${integer || "0"}${fraction ? `.${fraction}` : ""}`;
}

/** The number in a US-formatted string; null when empty or invalid. */
export function parseUsNumber(raw: string) {
  const normalized = normalizeUsNumber(raw);
  if (normalized === null) return null;
  const value = Number(normalized);
  return Number.isFinite(value) ? value : null;
}

const MONEY = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});
const INTEGER = new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 });

/** 3100 -> "$3,100.00". */
export function formatUsMoney(value: number) {
  return MONEY.format(value);
}

/** 1200 -> "1,200". */
export function formatUsInteger(value: number) {
  return INTEGER.format(value);
}

/** Money field on blur: "$3,100" -> "$3,100.00"; empty or invalid text is left as is. */
export function formatMoneyBlur(raw: string) {
  const value = parseUsNumber(raw);
  return value === null ? raw : formatUsMoney(value);
}

/**
 * "11202026" -> "11/20/2026" while typing. A slash after a single digit pads
 * it ("1/5/" -> "01/05/"); a pasted ISO date ("2026-11-20") is converted.
 */
export function formatDateTyping(raw: string) {
  const iso = /^\s*(\d{4})-(\d{2})-(\d{2})\s*$/.exec(raw);
  if (iso) return `${iso[2]}/${iso[3]}/${iso[1]}`;
  const groups = ["", "", ""];
  const sizes = [2, 2, 4];
  let group = 0;
  for (const char of raw) {
    if (char >= "0" && char <= "9") {
      if (groups[group]!.length === sizes[group]) {
        if (group === 2) break;
        group += 1;
      }
      groups[group] += char;
    } else if ((char === "/" || char === "-" || char === ".") && group < 2) {
      if (!groups[group]) continue;
      if (groups[group]!.length === 1) groups[group] = `0${groups[group]}`;
      group += 1;
    }
  }
  return groups.slice(0, group + 1).join("/");
}

/** "11/20/2026" (or "1/5/2026") -> "2026-11-20"; null when it is not a real date. */
export function parseUsDate(raw: string) {
  const match = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(raw.trim());
  if (!match) return null;
  const [, month = "", day = "", year = ""] = match;
  if (Number(year) < 2000) return null;
  const iso = `${year}-${month.padStart(2, "0")}-${day.padStart(2, "0")}`;
  return isDateValue(iso) ? iso : null;
}

/** "2026-11-20" -> "11/20/2026". */
export function formatUsDate(iso: string) {
  return `${iso.slice(5, 7)}/${iso.slice(8, 10)}/${iso.slice(0, 4)}`;
}

/**
 * A date range in short US style: "Nov 10, 2026", "Nov 1–30, 2026",
 * "Oct 28 – Nov 3, 2026", "Dec 28, 2025 – Jan 3, 2026". With
 * `withYear: false` the year is left out unless the range crosses years
 * ("Nov 10–16").
 */
export function formatUsDateRange(start: string, end: string, { withYear = true } = {}) {
  const from = dateParts(start);
  const to = dateParts(end);
  const year = withYear ? `, ${to.year}` : "";
  if (from.year !== to.year) {
    return `${MONTHS_SHORT[from.month]} ${from.day}, ${from.year} – ${MONTHS_SHORT[to.month]} ${to.day}, ${to.year}`;
  }
  if (start === end) return `${MONTHS_SHORT[from.month]} ${from.day}${year}`;
  if (from.month === to.month) return `${MONTHS_SHORT[from.month]} ${from.day}–${to.day}${year}`;
  return `${MONTHS_SHORT[from.month]} ${from.day} – ${MONTHS_SHORT[to.month]} ${to.day}${year}`;
}

function dateParts(iso: string) {
  return {
    year: Number(iso.slice(0, 4)),
    month: Number(iso.slice(5, 7)) - 1,
    day: Number(iso.slice(8, 10)),
  };
}

/**
 * Reformats `raw` and says where the caret goes, so typing in the middle of
 * "1,2|00" keeps the caret after the digit just typed. The caret keeps the
 * same number of significant characters (digits and the decimal dot) before
 * it, or after it with `anchor: "end"` (dates, where padding adds digits in
 * front).
 */
export function formatWithCaret(
  raw: string,
  caret: number,
  format: (raw: string) => string,
  { anchor = "start" }: { anchor?: "start" | "end" } = {},
) {
  const value = format(raw);
  const significant = (char: string) => (char >= "0" && char <= "9") || char === ".";
  const count = (text: string) => [...text].filter(significant).length;

  if (anchor === "end") {
    let remaining = count(raw.slice(caret));
    let position = value.length;
    while (position > 0 && remaining > 0) {
      position -= 1;
      if (significant(value[position]!)) remaining -= 1;
    }
    return { value, caret: position };
  }

  const before = count(raw.slice(0, caret));
  if (before === 0) {
    let position = 0;
    while (position < value.length && !significant(value[position]!)) position += 1;
    return { value, caret: position };
  }
  let seen = 0;
  for (let position = 0; position < value.length; position += 1) {
    if (significant(value[position]!)) seen += 1;
    if (seen === before) return { value, caret: position + 1 };
  }
  return { value, caret: value.length };
}
