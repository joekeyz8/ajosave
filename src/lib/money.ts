/**
 * Application-level mirror of the financial DB constraints (#27).
 * Validating before writes gives callers a clear 400 instead of a raw
 * Postgres constraint violation.
 */
import { badRequest } from "./errors";

/** numeric(20,7): 13 integer digits, 7 fractional digits. */
const USDC_PATTERN = /^\d{1,13}(\.\d{1,7})?$/;

export function assertValidUsdcAmount(value: unknown, field = "amount_usdc"): string {
  const str = typeof value === "number" ? String(value) : value;
  if (typeof str !== "string" || !USDC_PATTERN.test(str)) {
    throw badRequest(`${field} must be a non-negative decimal with at most 7 decimal places`, { field });
  }
  if (Number(str) <= 0) {
    throw badRequest(`${field} must be greater than zero`, { field });
  }
  return str;
}

export function assertValidPartialPayment(paid: number, due: number): void {
  if (!Number.isFinite(paid) || paid < 0) {
    throw badRequest("amount_paid_usdc must be non-negative");
  }
  if (paid > due) {
    throw badRequest("amount_paid_usdc cannot exceed amount_usdc");
  }
}

/** Supported fiat contribution currencies (#567). */
export const SUPPORTED_FIAT_CURRENCIES = ["NGN", "USD", "GBP", "EUR"] as const;

export type FiatCurrency = (typeof SUPPORTED_FIAT_CURRENCIES)[number];

/**
 * Decimal precision per currency:
 * - NGN has no minor unit in practice (whole naira).
 * - USD/GBP/EUR use 2 decimal places (cents/pence).
 */
const FIAT_DECIMAL_PLACES: Record<FiatCurrency, number> = {
  NGN: 0,
  USD: 2,
  GBP: 2,
  EUR: 2,
};

/** numeric(20,2) for USD/GBP/EUR, numeric(20,0) for NGN. */
const FIAT_PATTERNS: Record<FiatCurrency, RegExp> = {
  NGN: /^\d{1,20}$/,
  USD: /^\d{1,18}(\.\d{1,2})?$/,
  GBP: /^\d{1,18}(\.\d{1,2})?$/,
  EUR: /^\d{1,18}(\.\d{1,2})?$/,
};

export function isSupportedFiatCurrency(value: unknown): value is FiatCurrency {
  return typeof value === "string" && (SUPPORTED_FIAT_CURRENCIES as readonly string[]).includes(value);
}

export function assertValidFiatCurrency(value: unknown, field = "currency"): FiatCurrency {
  if (!isSupportedFiatCurrency(value)) {
    throw badRequest(`${field} must be one of ${SUPPORTED_FIAT_CURRENCIES.join(", ")}`, { field });
  }
  return value;
}

export function assertValidFiatAmount(
  value: unknown,
  currency: unknown,
  field = "amount_fiat",
): string {
  const code = assertValidFiatCurrency(currency, "currency");
  const str = typeof value === "number" ? String(value) : value;
  const decimals = FIAT_DECIMAL_PLACES[code];
  const pattern = FIAT_PATTERNS[code];

  if (typeof str !== "string" || !pattern.test(str)) {
    const precisionMsg =
      decimals === 0
        ? "a whole number with no decimal places"
        : `a non-negative decimal with at most ${decimals} decimal places`;
    throw badRequest(`${field} must be ${precisionMsg} for ${code}`, { field, currency: code });
  }
  if (Number(str) <= 0) {
    throw badRequest(`${field} must be greater than zero`, { field, currency: code });
  }
  return str;
}