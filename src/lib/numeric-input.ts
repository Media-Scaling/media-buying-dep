import { normalizeUsNumber } from "./us-format.ts";

export type NumberInputOptions = {
  label: string;
  required?: boolean;
  integer?: boolean;
  min?: number;
  max?: number;
};

export type NumberInputResult = { ok: true; value: number | null } | { ok: false; error: string };

/**
 * Parses a US-formatted number ("1,234.56", "$3,100.00", "12.5%") without ever
 * returning NaN. European "1.234,56" is not accepted (the Hub is US only).
 */
export function parseNumberInput(raw: string, options: NumberInputOptions): NumberInputResult {
  const input = raw.trim();
  if (!input) {
    return options.required
      ? { ok: false, error: `${options.label} is required.` }
      : { ok: true, value: null };
  }

  const normalized = normalizeUsNumber(input);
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

function invalidNumber(label: string): NumberInputResult {
  return {
    ok: false,
    error: `${label} must be a valid number, like 1,234.56.`,
  };
}
