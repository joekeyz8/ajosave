import Stripe from 'stripe';
import { serverConfig } from '@/lib/config';

export type StripeSupportedCurrency = 'USD' | 'GBP' | 'EUR';

export const STRIPE_SUPPORTED_CURRENCIES: readonly StripeSupportedCurrency[] = [
  'USD',
  'GBP',
  'EUR',
] as const;

const ZERO_DECIMAL_CURRENCIES = new Set<string>(['JPY', 'KRW', 'VND']);

export interface InitializeStripePaymentParams {
  email: string;
  /** Amount in major currency units (e.g. 25.50 USD). */
  amount: number;
  currency: string;
  reference: string;
  callbackUrl: string;
  metadata?: Record<string, string>;
}

export interface InitializeStripePaymentResult {
  authorizationUrl: string;
  reference: string;
  sessionId: string;
}

export interface StripeWebhookEvent {
  id: string;
  type: string;
  data: {
    object: Record<string, unknown>;
  };
}

let stripeClient: Stripe | null = null;

function getStripeSecretKey(): string {
  const key =
    serverConfig?.stripe?.secretKey ??
    process.env.STRIPE_SECRET_KEY ??
    '';
  if (!key) {
    throw new Error('STRIPE_SECRET_KEY is not configured');
  }
  return key;
}

function getStripeWebhookSecret(): string {
  const secret =
    serverConfig?.stripe?.webhookSecret ??
    process.env.STRIPE_WEBHOOK_SECRET ??
    '';
  if (!secret) {
    throw new Error('STRIPE_WEBHOOK_SECRET is not configured');
  }
  return secret;
}

export function getStripeClient(): Stripe {
  if (!stripeClient) {
    stripeClient = new Stripe(getStripeSecretKey(), {
      apiVersion: '2024-06-20',
    });
  }
  return stripeClient;
}

export function isStripeSupportedCurrency(
  currency: string,
): currency is StripeSupportedCurrency {
  return (STRIPE_SUPPORTED_CURRENCIES as readonly string[]).includes(
    currency.toUpperCase(),
  );
}

/**
 * Converts a major-unit amount to the smallest currency unit (cents/pence),
 * rounding to the nearest integer to avoid floating point drift.
 */
export function toSmallestCurrencyUnit(
  amount: number,
  currency: string,
): number {
  const normalized = currency.toUpperCase();
  if (ZERO_DECIMAL_CURRENCIES.has(normalized)) {
    return Math.round(amount);
  }
  return Math.round(amount * 100);
}

/**
 * Applies the same platform fee logic as Paystack: a percentage fee plus a
 * flat fee, capped at the transaction amount. Returns the fee in major units.
 */
export function calculatePlatformFee(
  amount: number,
  currency: string,
): number {
  const normalized = currency.toUpperCase();
  const percentageRate = 0.015; // 1.5%
  const flatFeeByCurrency: Record<string, number> = {
    USD: 0.25,
    GBP: 0.2,
    EUR: 0.25,
  };
  const flatFee = flatFeeByCurrency[normalized] ?? 0;
  const fee = amount * percentageRate + flatFee;
  return Math.min(Math.max(fee, 0), amount);
}

/**
 * Creates a Stripe Checkout Session for a one-off payment and returns the
 * hosted authorization URL plus the reference used to reconcile the payment.
 */
export async function initializePayment(
  params: InitializeStripePaymentParams,
): Promise<InitializeStripePaymentResult> {
  const { email, amount, currency, reference, callbackUrl, metadata } = params;

  if (!isStripeSupportedCurrency(currency)) {
    throw new Error(
      `Unsupported Stripe currency: ${currency}. Supported: ${STRIPE_SUPPORTED_CURRENCIES.join(', ')}`,
    );
  }

  if (!Number.isFinite(amount) || amount <= 0) {
    throw new Error('Amount must be a positive number');
  }

  const normalizedCurrency = currency.toUpperCase() as StripeSupportedCurrency;
  const amountInSmallestUnit = toSmallestCurrencyUnit(
    amount,
    normalizedCurrency,
  );
  const feeInSmallestUnit = toSmallestCurrencyUnit(
    calculatePlatformFee(amount, normalizedCurrency),
    normalizedCurrency,
  );

  const stripe = getStripeClient();

  const session = await stripe.checkout.sessions.create({
    mode: 'payment',
    customer_email: email,
    client_reference_id: reference,
    line_items: [
      {
        quantity: 1,
        price_data: {
          currency: normalizedCurrency.toLowerCase(),
          unit_amount: amountInSmallestUnit,
          product_data: {
            name: 'Circle contribution',
          },
        },
      },
    ],
    metadata: {
      ...(metadata ?? {}),
      reference,
      currency: normalizedCurrency,
      platform_fee: String(feeInSmallestUnit),
    },
    payment_intent_data: {
      metadata: {
        ...(metadata ?? {}),
        reference,
        currency: normalizedCurrency,
        platform_fee: String(feeInSmallestUnit),
      },
    },
    success_url: callbackUrl,
    cancel_url: callbackUrl,
  });

  if (!session.url) {
    throw new Error('Stripe did not return an authorization URL');
  }

  return {
    authorizationUrl: session.url,
    reference,
    sessionId: session.id,
  };
}

/**
 * Verifies a Stripe webhook signature and returns the parsed event.
 * Throws if the signature is missing or invalid.
 */
export function verifyWebhookSignature(
  payload: string | Buffer,
  signature: string | string[] | undefined,
): StripeWebhookEvent {
  if (!signature) {
    throw new Error('Missing Stripe webhook signature');
  }

  const stripe = getStripeClient();
  const event = stripe.webhooks.constructEvent(
    payload,
    signature,
    getStripeWebhookSecret(),
  );

  return event as unknown as StripeWebhookEvent;
}

export default {
  initializePayment,
  verifyWebhookSignature,
  isStripeSupportedCurrency,
  toSmallestCurrencyUnit,
  calculatePlatformFee,
  getStripeClient,
  STRIPE_SUPPORTED_CURRENCIES,
};