import axios from "axios";
import { serverConfig } from "@/server/config";
import type { SupportedCurrency } from "@/types";
import { toSmallestUnit } from "./currency";
import { getCorrelationId } from "./correlation";
import { paystackBreaker, CircuitOpenError } from "./circuit-breaker";

const client = axios.create({
  baseURL: "https://api.paystack.co",
  maxRedirects: 0,
  headers: { Authorization: `Bearer ${serverConfig.paystack.secretKey}` },
});

// Forward correlation ID on every outbound request
client.interceptors.request.use((config) => {
  const correlationId = getCorrelationId();
  if (correlationId) config.headers["x-correlation-id"] = correlationId;
  return config;
});

// Child span per Paystack HTTP call (#479)
instrumentHttpClient(client, "paystack");

// Paystack is NGN-only for multi-currency routing (#567).
// USD/GBP/EUR must be routed through the Stripe provider instead.
const PAYSTACK_CURRENCY_MAP: Partial<Record<SupportedCurrency, string>> = {
  NGN: "NGN",
};

/**
 * Returns true when the given currency should be processed by Paystack.
 * All other currencies (USD, GBP, EUR) are handled by the Stripe provider.
 */
export function isPaystackCurrency(currency: SupportedCurrency): boolean {
  return currency === "NGN";
}

/** Platform fee as a fraction (e.g. 0.005 = 0.5%). Configurable via PLATFORM_FEE_PERCENT. */
export const PLATFORM_FEE_RATE =
  parseFloat(process.env.PLATFORM_FEE_PERCENT ?? "0.5") / 100;

/**
 * Calculate the platform fee for a given amount.
 * Returns the fee in the same unit as `amount`.
 */
export function calculatePlatformFee(amount: number): number {
  return Math.round(amount * PLATFORM_FEE_RATE);
}

/**
 * Initialize a Paystack payment. Paystack only supports NGN; callers must route
 * USD/GBP/EUR through the Stripe provider. Passing a non-NGN currency throws
 * loudly rather than silently charging the wrong provider.
 */
export async function initializePayment(params: {
  email: string;
  amount: number;
  currency: SupportedCurrency;
  reference: string;
  callbackUrl: string;
  metadata?: Record<string, unknown>;
}): Promise<{ authorizationUrl: string; reference: string; platformFee: number }> {
  const paystackCurrency = PAYSTACK_CURRENCY_MAP[params.currency];
  if (!paystackCurrency) {
    throw new Error(
      `Paystack does not support currency ${params.currency}; route via Stripe provider`
    );
  }
  const amountInSmallestUnit = toSmallestUnit(params.amount, params.currency);
  const platformFee = calculatePlatformFee(amountInSmallestUnit);

  const body: Record<string, unknown> = {
    email: params.email,
    amount: amountInSmallestUnit,
    currency: paystackCurrency,
    reference: params.reference,
    callback_url: params.callbackUrl,
    metadata: {
      ...params.metadata,
      platform_fee: platformFee,
      platform_fee_rate: PLATFORM_FEE_RATE,
    },
  };

  // Add split if platform subaccount is configured
  const platformSubaccount = serverConfig.paystack.platformSubaccount;
  if (platformSubaccount) {
    body.split = {
      type: "flat",
      bearer_type: "subaccount",
      subaccounts: [{ subaccount: platformSubaccount, share: platformFee }],
    };
  }

  const { data } = await paystackBreaker.execute(() => client.post("/transaction/initialize", body));
  return {
    authorizationUrl: data.data.authorization_url,
    reference: data.data.reference,
    platformFee,
  };
}

export async function verifyPayment(
  reference: string
): Promise<{
  status: "success" | "failed" | "pending";
  amount: number;
  currency: string;
}> {
  const { data } = await paystackBreaker.execute(() => client.get(`/transaction/verify/${reference}`));
  return {
    status: data.data.status,
    amount: data.data.amount,
    currency: data.data.currency,
  };
}
