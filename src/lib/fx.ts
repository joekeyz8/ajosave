import axios from "axios";
import { getRedis } from "@/lib/redis";

const CACHE_KEY_PREFIX = "fx:per_usdc:";
const FALLBACK_KEY_PREFIX = "fx:per_usdc:last_known:";
const CACHE_TTL_SECONDS = 300; // 5 minutes
export const SUPPORTED_FIAT_CURRENCIES = ["NGN", "USD", "GBP", "EUR"] as const;
export type SupportedFiatCurrency = (typeof SUPPORTED_FIAT_CURRENCIES)[number];

const HARDCODED_FALLBACKS: Record<string, number> = {
  NGN: 1600,
  GBP: 0.8,
  EUR: 0.9,
  USD: 1.0,
};

const USDC_DECIMALS = 7;

// Stellar DEX order-book: USDC (testnet issuer) / NGN (native proxy via XLM)
// We use the Horizon /order_book endpoint for USDC→XLM then a NGN/XLM rate.
// For simplicity we use exchangeratesapi or a public forex endpoint.
async function fetchLiveRate(currency: string): Promise<number> {
  // Use ExchangeRate-API (free tier, no key needed for basic endpoint)
  const { data } = await axios.get(
    "https://open.er-api.com/v6/latest/USD",
    { timeout: 5000, maxRedirects: 0 }
  );
  const rate: number = data.rates?.[currency];
  if (!rate) throw new Error(`${currency} rate missing from FX response`);
  // USDC ≈ 1 USD
  return rate;
}

export async function getFiatPerUsdc(currency: string): Promise<number> {
  const code = currency.toUpperCase();

  // USDC is pegged 1:1 to USD — no external call needed.
  if (code === "USD") return 1.0;

  if (!(SUPPORTED_FIAT_CURRENCIES as readonly string[]).includes(code)) {
    throw new Error(`Unsupported currency: ${currency}`);
  }

  const redis = await getRedis();
  const cacheKey = `${CACHE_KEY_PREFIX}${code}`;
  const fallbackKey = `${FALLBACK_KEY_PREFIX}${code}`;

  const cached = await redis.get(cacheKey);
  if (cached) return parseFloat(cached);

  try {
    const rate = await fetchLiveRate(code);
    console.info(`[FX] Live ${code}/USDC rate: ${rate}`);
    await redis.setEx(cacheKey, CACHE_TTL_SECONDS, String(rate));
    await redis.set(fallbackKey, String(rate)); // persist last known indefinitely
    return rate;
  } catch (err) {
    console.error(`[FX] Failed to fetch live rate for ${code}, using fallback:`, err);
    const lastKnown = await redis.get(fallbackKey);
    const rate = lastKnown ? parseFloat(lastKnown) : (HARDCODED_FALLBACKS[code] || 1.0);
    console.warn(`[FX] Fallback ${code}/USDC rate: ${rate}`);
    return rate;
  }
}

/**
 * Convert a fiat amount into a 7-decimal USDC string using the live FX rate.
 * e.g. convertFiatToUsdc(1600, "NGN") -> "1.0000000"
 */
export async function convertFiatToUsdc(
  amount: number,
  currency: string
): Promise<string> {
  if (!Number.isFinite(amount) || amount < 0) {
    throw new Error(`Invalid fiat amount: ${amount}`);
  }
  const rate = await getFiatPerUsdc(currency);
  if (!Number.isFinite(rate) || rate <= 0) {
    throw new Error(`Invalid FX rate for ${currency}: ${rate}`);
  }
  const usdc = amount / rate;
  return usdc.toFixed(USDC_DECIMALS);
}
