export type NumberInputOptions = {
  label: string;
  required?: boolean;
  integer?: boolean;
  min?: number;
  max?: number;
};

export type NumberInputResult = { ok: true; value: number | null } | { ok: false; error: string };

/** Parses common English and European numeric formats without ever returning NaN. */
export function parseNumberInput(raw: string, options: NumberInputOptions): NumberInputResult {
  const input = raw.trim();
  if (!input) {
    return options.required
      ? { ok: false, error: `${options.label} is required.` }
      : { ok: true, value: null };
  }

  const normalized = normalizeNumber(input);
  if (normalized === null) return invalidNumber(options.label);

  const value = Number(normalized);
  if (!Number.isFinite(value)) return invalidNumber(options.label);
  if (options.integer && !Number.isInteger(value)) {
    return { ok: false, error: `${options.label} must be a whole number.` };
  }
  if (options.min !== undefined && value < options.min) {
    return { ok: false, error: `${options.label} must be at least ${options.min}.` };
  }
  if (options.max !== undefined && value > options.max) {
    return { ok: false, error: `${options.label} must be at most ${options.max}.` };
  }

  return { ok: true, value };
}

function normalizeNumber(input: string) {
  if (/[\s\u00a0\u202f]/.test(input)) return null;
  const compact = input;
  if (!/^[+-]?(?:\d+(?:[.,]\d+)*|[.,]\d+)$/.test(compact)) return null;

  const sign = compact.startsWith("-") ? "-" : compact.startsWith("+") ? "+" : "";
  const unsigned = sign ? compact.slice(1) : compact;
  const commas = unsigned.match(/,/g)?.length ?? 0;
  const dots = unsigned.match(/\./g)?.length ?? 0;

  if (commas > 0 && dots > 0) {
    const decimalSeparator = unsigned.lastIndexOf(",") > unsigned.lastIndexOf(".") ? "," : ".";
    const groupingSeparator = decimalSeparator === "," ? "." : ",";
    if ((decimalSeparator === "," ? commas : dots) !== 1) return null;

    const parts = unsigned.split(decimalSeparator);
    const integerPart = parts[0] ?? "";
    const fractionPart = parts[1] ?? "";
    if (!fractionPart || !validGroupedInteger(integerPart, groupingSeparator)) return null;
    return `${sign}${integerPart.split(groupingSeparator).join("")}.${fractionPart}`;
  }

  const separator = commas ? "," : dots ? "." : null;
  if (!separator) return `${sign}${unsigned}`;

  const separatorCount = separator === "," ? commas : dots;
  if (separatorCount > 1) {
    return validGroupedInteger(unsigned, separator)
      ? `${sign}${unsigned.split(separator).join("")}`
      : null;
  }

  const parts = unsigned.split(separator);
  const integerPart = parts[0] ?? "";
  const fractionPart = parts[1] ?? "";
  if (!fractionPart) return null;
  const looksLikeThousands = /^\d{1,3}$/.test(integerPart) && fractionPart.length === 3;
  if (looksLikeThousands && integerPart !== "0") return null;
  return `${sign}${integerPart || "0"}.${fractionPart}`;
}

function validGroupedInteger(value: string, separator: string) {
  const [first = "", ...rest] = value.split(separator);
  return /^\d{1,3}$/.test(first) && rest.every((part) => /^\d{3}$/.test(part));
}

function invalidNumber(label: string): NumberInputResult {
  return {
    ok: false,
    error: `${label} must be a valid number. Use 1,234.56 or 1.234,56; avoid ambiguous values such as 1,234.`,
  };
}
