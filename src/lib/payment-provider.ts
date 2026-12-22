import * as paystack from './paystack';
import * as stripe from './stripe';

export type FiatCurrency = 'NGN' | 'USD' | 'GBP' | 'EUR';

export type FiatProvider = 'paystack' | 'stripe';

export interface InitializeFiatPaymentParams {
  currency: FiatCurrency;
  amount: number;
  email?: string;
  reference?: string;
  metadata?: Record<string, unknown>;
  callbackUrl?: string;
}

export interface InitializeFiatPaymentResult {
  provider: FiatProvider;
  reference: string;
  authorizationUrl?: string;
  clientSecret?: string;
  raw?: unknown;
}

export interface VerifyFiatWebhookResult {
  provider: FiatProvider;
  valid: boolean;
  event?: unknown;
  raw?: unknown;
}

const CURRENCY_PROVIDER_MAP: Record<FiatCurrency, FiatProvider> = {
  NGN: 'paystack',
  USD: 'stripe',
  GBP: 'stripe',
  EUR: 'stripe',
};

export function getFiatProviderForCurrency(currency: string): FiatProvider {
  const normalized = currency.toUpperCase() as FiatCurrency;
  const provider = CURRENCY_PROVIDER_MAP[normalized];
  if (!provider) {
    throw new Error(
      `Unsupported fiat currency "${currency}". Supported currencies are: ${Object.keys(
        CURRENCY_PROVIDER_MAP,
      ).join(', ')}.`,
    );
  }
  return provider;
}

export function isSupportedFiatCurrency(currency: string): currency is FiatCurrency {
  return currency.toUpperCase() in CURRENCY_PROVIDER_MAP;
}

export async function initializeFiatPayment(
  params: InitializeFiatPaymentParams,
): Promise<InitializeFiatPaymentResult> {
  const provider = getFiatProviderForCurrency(params.currency);

  if (provider === 'paystack') {
    const result = await paystack.initializeTransaction({
      amount: params.amount,
      email: params.email,
      reference: params.reference,
      metadata: params.metadata,
      callbackUrl: params.callbackUrl,
    });

    return {
      provider,
      reference: result.reference,
      authorizationUrl: result.authorizationUrl,
      raw: result,
    };
  }

  const result = await stripe.createPaymentIntent({
    amount: params.amount,
    currency: params.currency.toLowerCase(),
    email: params.email,
    metadata: params.metadata,
  });

  return {
    provider,
    reference: result.reference,
    clientSecret: result.clientSecret,
    raw: result,
  };
}

export async function verifyFiatWebhook(
  provider: FiatProvider,
  payload: string | Record<string, unknown>,
  signature: string,
): Promise<VerifyFiatWebhookResult> {
  if (provider === 'paystack') {
    const valid = paystack.verifyWebhookSignature(payload, signature);
    if (!valid) {
      return { provider, valid: false };
    }
    const event = typeof payload === 'string' ? JSON.parse(payload) : payload;
    return { provider, valid: true, event, raw: event };
  }

  if (provider === 'stripe') {
    const event = stripe.constructWebhookEvent(payload, signature);
    if (!event) {
      return { provider, valid: false };
    }
    return { provider, valid: true, event, raw: event };
  }

  throw new Error(`Unsupported fiat provider "${String(provider)}".`);
}