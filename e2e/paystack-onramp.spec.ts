import { test, expect, type APIRequestContext } from '@playwright/test';
import crypto from 'node:crypto';

/**
 * E2E: NGN → USDC on-ramp contribution flow via Paystack test mode.
 *
 * Covers:
 *  1. User initiates a contribution (POST /api/v1/circles/{id}/contribute),
 *     Paystack test webhook fires (HMAC-SHA512 signed), contribution is credited.
 *  2. Replaying the identical webhook does not double-credit (idempotency via processed_webhooks).
 *  3. A charge.failed webhook sets the contribution status to 'failed'.
 *
 * Requires PAYSTACK_TEST_SECRET_KEY in env/CI secrets. When absent, the suite
 * is skipped gracefully so local runs without Paystack credentials still pass.
 */

const PAYSTACK_TEST_SECRET_KEY = process.env.PAYSTACK_TEST_SECRET_KEY;
const WEBHOOK_PATH = '/api/v1/webhooks/paystack';

const hasPaystackKey = Boolean(PAYSTACK_TEST_SECRET_KEY && PAYSTACK_TEST_SECRET_KEY.trim().length > 0);

function uniqueSuffix(): string {
  return `${Date.now()}-${crypto.randomBytes(6).toString('hex')}`;
}

function signPaystackPayload(rawBody: string, secret: string): string {
  return crypto.createHmac('sha512', secret).update(rawBody).digest('hex');
}

async function postPaystackWebhook(
  request: APIRequestContext,
  payload: Record<string, unknown>,
  secret: string,
): Promise<{ status: number; body: string }> {
  const rawBody = JSON.stringify(payload);
  const signature = signPaystackPayload(rawBody, secret);

  const response = await request.post(WEBHOOK_PATH, {
    headers: {
      'content-type': 'application/json',
      'x-paystack-signature': signature,
    },
    data: rawBody,
  });

  return { status: response.status(), body: await response.text() };
}

test.describe('Paystack NGN → USDC on-ramp E2E', () => {
  test.skip(
    !hasPaystackKey,
    'PAYSTACK_TEST_SECRET_KEY is not set; skipping Paystack on-ramp E2E tests.',
  );

  let circleId: string;
  let contributionId: string;
  let reference: string;
  let eventId: string;

  test.beforeEach(async ({ request }) => {
    // Authenticate a test user via the existing mockAuthSession helper.
    // The helper is expected to set the session cookie on the request context.
    const { mockAuthSession } = await import('./helpers/mockAuthSession');
    await mockAuthSession(request);

    circleId = process.env.E2E_TEST_CIRCLE_ID ?? 'test-circle-1';
    reference = `ngn-onramp-${uniqueSuffix()}`;
    eventId = `evt-${uniqueSuffix()}`;
  });

  test('initiates payment, processes webhook, and credits contribution', async ({ request }) => {
    // 1. Initiate contribution through the API.
    const initiateResponse = await request.post(`/api/v1/circles/${circleId}/contribute`, {
      data: {
        amount: 5000,
        currency: 'NGN',
        paymentProvider: 'paystack',
        reference,
      },
    });

    expect(initiateResponse.ok(), `contribute failed: ${initiateResponse.status()}`).toBeTruthy();
    const initiateBody = await initiateResponse.json();
    contributionId = initiateBody?.data?.contributionId ?? initiateBody?.contributionId ?? initiateBody?.id;
    expect(contributionId, 'contributionId should be returned by contribute endpoint').toBeTruthy();

    // 2. Fire a correctly HMAC-SHA512-signed Paystack test webhook (charge.success).
    const webhookPayload = {
      event: 'charge.success',
      data: {
        id: Number(`${Date.now()}`.slice(-9)),
        reference,
        status: 'success',
        amount: 500000, // Paystack amounts are in kobo (5000 NGN)
        currency: 'NGN',
        metadata: {
          contributionId,
          circleId,
        },
      },
    };

    const webhookResult = await postPaystackWebhook(request, webhookPayload, PAYSTACK_TEST_SECRET_KEY!);
    expect(webhookResult.status, `webhook failed: ${webhookResult.body}`).toBeLessThan(300);

    // 3. Assert the contribution is credited.
    const contributionResponse = await request.get(`/api/v1/contributions/${contributionId}`);
    expect(contributionResponse.ok()).toBeTruthy();
    const contributionBody = await contributionResponse.json();
    const contribution = contributionBody?.data ?? contributionBody;

    expect(contribution.status).toBe('completed');
    expect(contribution.creditedAmount ?? contribution.amount).toBeGreaterThan(0);
  });

  test('duplicate webhook does not double-credit (idempotency)', async ({ request }) => {
    // Initiate a fresh contribution for this test.
    const initiateResponse = await request.post(`/api/v1/circles/${circleId}/contribute`, {
      data: {
        amount: 7500,
        currency: 'NGN',
        paymentProvider: 'paystack',
        reference,
      },
    });
    expect(initiateResponse.ok()).toBeTruthy();
    const initiateBody = await initiateResponse.json();
    contributionId = initiateBody?.data?.contributionId ?? initiateBody?.contributionId ?? initiateBody?.id;
    expect(contributionId).toBeTruthy();

    const webhookPayload = {
      event: 'charge.success',
      data: {
        id: Number(`${Date.now()}`.slice(-9)),
        reference,
        status: 'success',
        amount: 750000,
        currency: 'NGN',
        metadata: { contributionId, circleId },
      },
    };

    // First delivery.
    const first = await postPaystackWebhook(request, webhookPayload, PAYSTACK_TEST_SECRET_KEY!);
    expect(first.status).toBeLessThan(300);

    const afterFirst = await request.get(`/api/v1/contributions/${contributionId}`);
    const firstBody = await afterFirst.json();
    const firstContribution = firstBody?.data ?? firstBody;
    const creditedAfterFirst = firstContribution.creditedAmount ?? firstContribution.amount;

    // Replay the identical webhook.
    const second = await postPaystackWebhook(request, webhookPayload, PAYSTACK_TEST_SECRET_KEY!);
    expect(second.status).toBeLessThan(300);

    const afterSecond = await request.get(`/api/v1/contributions/${contributionId}`);
    const secondBody = await afterSecond.json();
    const secondContribution = secondBody?.data ?? secondBody;
    const creditedAfterSecond = secondContribution.creditedAmount ?? secondContribution.amount;

    // No double credit.
    expect(creditedAfterSecond).toBe(creditedAfterFirst);
    expect(secondContribution.status).toBe('completed');
  });

  test('failed payment webhook sets contribution status to failed', async ({ request }) => {
    const initiateResponse = await request.post(`/api/v1/circles/${circleId}/contribute`, {
      data: {
        amount: 3000,
        currency: 'NGN',
        paymentProvider: 'paystack',
        reference,
      },
    });
    expect(initiateResponse.ok()).toBeTruthy();
    const initiateBody = await initiateResponse.json();
    contributionId = initiateBody?.data?.contributionId ?? initiateBody?.contributionId ?? initiateBody?.id;
    expect(contributionId).toBeTruthy();

    const failedPayload = {
      event: 'charge.failed',
      data: {
        id: Number(`${Date.now()}`.slice(-9)),
        reference,
        status: 'failed',
        amount: 300000,
        currency: 'NGN',
        gateway_response: 'Declined',
        metadata: { contributionId, circleId },
      },
    };

    const result = await postPaystackWebhook(request, failedPayload, PAYSTACK_TEST_SECRET_KEY!);
    expect(result.status, `failed webhook error: ${result.body}`).toBeLessThan(300);

    const contributionResponse = await request.get(`/api/v1/contributions/${contributionId}`);
    expect(contributionResponse.ok()).toBeTruthy();
    const contributionBody = await contributionResponse.json();
    const contribution = contributionBody?.data ?? contributionBody;

    expect(contribution.status).toBe('failed');
  });
});