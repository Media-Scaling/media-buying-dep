const DISPLAY_LOCALE = "en-US";
const DATE_ONLY_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;

type NumericValue = number | null | undefined;

function finiteValue(value: NumericValue) {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

export function formatCurrency(value: NumericValue, currency = "USD") {
  const numericValue = finiteValue(value);
  if (numericValue === null) return "—";

  try {
    return new Intl.NumberFormat(DISPLAY_LOCALE, {
      style: "currency",
      currency,
      currencyDisplay: "symbol",
    }).format(numericValue);
  } catch {
    return "—";
  }
}

export function formatDecimal(
  value: NumericValue,
  options: { minimumFractionDigits?: number; maximumFractionDigits?: number } = {},
) {
  const numericValue = finiteValue(value);
  if (numericValue === null) return "—";

  return new Intl.NumberFormat(DISPLAY_LOCALE, {
    minimumFractionDigits: options.minimumFractionDigits ?? 0,
    maximumFractionDigits: options.maximumFractionDigits ?? 2,
  }).format(numericValue);
}

export function formatInteger(value: NumericValue) {
  const numericValue = finiteValue(value);
  if (numericValue === null) return "—";
  return new Intl.NumberFormat(DISPLAY_LOCALE, { maximumFractionDigits: 0 }).format(numericValue);
}

/** Formats a value that is already expressed as a percentage (for example, 12.5). */
export function formatPercentage(value: NumericValue, maximumFractionDigits = 2) {
  const formatted = formatDecimal(value, { maximumFractionDigits });
  return formatted === "—" ? formatted : `${formatted}%`;
}

export function formatRoasValue(value: NumericValue) {
  if (value === Number.POSITIVE_INFINITY) return "∞";
  if (value === Number.NEGATIVE_INFINITY) return "-∞";
  const numericValue = finiteValue(value);
  if (numericValue === null) return "—";
  return `${formatDecimal(numericValue, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}x`;
}

/**
 * Date-only database values represent calendar dates, not instants. Formatting them in UTC keeps
 * YYYY-MM-DD stable for users west of Greenwich instead of shifting them to the previous day.
 */
export function formatDate(value: string | null | undefined) {
  if (!value) return "—";

  const dateOnly = DATE_ONLY_PATTERN.exec(value);
  const date = dateOnly
    ? new Date(Date.UTC(Number(dateOnly[1]), Number(dateOnly[2]) - 1, Number(dateOnly[3])))
    : new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  if (
    dateOnly &&
    (date.getUTCFullYear() !== Number(dateOnly[1]) ||
      date.getUTCMonth() !== Number(dateOnly[2]) - 1 ||
      date.getUTCDate() !== Number(dateOnly[3]))
  ) {
    return "—";
  }

  return new Intl.DateTimeFormat(DISPLAY_LOCALE, {
    ...(dateOnly ? { timeZone: "UTC" } : {}),
  }).format(date);
}

export function formatDateTime(value: string | null | undefined) {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return new Intl.DateTimeFormat(DISPLAY_LOCALE, {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(date);
}

export function formatMonthPeriod(value: string | null | undefined) {
  if (!value) return "—";
  const dateOnly = DATE_ONLY_PATTERN.exec(value);
  if (!dateOnly) return "—";

  const date = new Date(Date.UTC(Number(dateOnly[1]), Number(dateOnly[2]) - 1, 1));
  if (
    Number.isNaN(date.getTime()) ||
    date.getUTCFullYear() !== Number(dateOnly[1]) ||
    date.getUTCMonth() !== Number(dateOnly[2]) - 1
  ) {
    return "—";
  }
  return new Intl.DateTimeFormat(DISPLAY_LOCALE, {
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  }).format(date);
}
