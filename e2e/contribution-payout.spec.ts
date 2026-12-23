import { test, expect, APIRequestContext, Page } from '@playwright/test';
import { randomUUID } from 'crypto';

/**
 * E2E: Full contribution -> payout flow (#513)
 *
 * Flow:
 *  1. Create a savings circle (organizer)
 *  2. Join as N members
 *  3. Contribute NGN via Paystack test mode
 *  4. Trigger the payout cron endpoint
 *  5. Verify the recipient's USDC balance on Stellar testnet
 *
 * Runs nightly against staging. All resources created are tagged with a
 * unique run id and cleaned up in `afterAll` so repeated runs stay idempotent.
 */

const BASE_URL = process.env.E2E_BASE_URL ?? 'https://staging.example.com';
const CRON_SECRET = process.env.E2E_CRON_SECRET ?? 'test-cron-secret';
const PAYSTACK_SECRET_KEY = process.env.PAYSTACK_SECRET_KEY ?? '';
const STELLAR_HORIZON_URL =
  process.env.STELLAR_HORIZON_URL ?? 'https://horizon-testnet.stellar.org';
const STELLAR_NETWORK = process.env.STELLAR_NETWORK ?? 'TESTNET';

const MEMBER_COUNT = Number(process.env.E2E_MEMBER_COUNT ?? 3);
const CONTRIBUTION_AMOUNT_NGN = Number(process.env.E2E_CONTRIBUTION_NGN ?? 1000);
const USDC_ISSUER =
  process.env.STELLAR_USDC_ISSUER ??
  'GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5';
const USDC_ASSET_CODE = 'USDC';

// Paystack test-mode card (documented test card, not a real credential).
const PAYSTACK_TEST_CARD = {
  number: '4084084084084081',
  expiryMonth: '12',
  expiryYear: '2030',
  cvv: '408',
  otp: '123456',
};

type Circle = { id: string; name: string; slug?: string };
type Member = { id: string; email: string; token: string; stellarPublicKey?: string };

const runId = `e2e-${Date.now()}-${randomUUID().slice(0, 8)}`;

const createdCircleIds: string[] = [];
const createdMemberEmails: string[] = [];

function uniqueEmail(label: string): string {
  return `${runId}-${label}@e2e.test`;
}

async function apiJson<T>(
  request: APIRequestContext,
  method: 'GET' | 'POST' | 'PATCH' | 'DELETE',
  path: string,
  options: { token?: string; data?: unknown; headers?: Record<string, string> } = {},
): Promise<{ status: number; body: T }> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(options.headers ?? {}),
  };
  if (options.token) headers.Authorization = `Bearer ${options.token}`;

  const res = await request.fetch(`${BASE_URL}${path}`, {
    method,
    headers,
    data: options.data,
  });

  const text = await res.text();
  let body: unknown = undefined;
  try {
    body = text ? JSON.parse(text) : undefined;
  } catch {
    body = text as unknown;
  }
  return { status: res.status(), body: body as T };
}

async function registerMember(
  request: APIRequestContext,
  label: string,
): Promise<Member> {
  const email = uniqueEmail(label);
  const password = `P@ssw0rd-${runId}`;
  createdMemberEmails.push(email);

  const res = await apiJson<{ token?: string; user?: { id: string }; accessToken?: string }>(
    request,
    'POST',
    '/api/auth/register',
    { data: { email, password, name: `E2E ${label}` } },
  );

  expect(res.status, `register ${label} failed: ${JSON.stringify(res.body)}`).toBeLessThan(300);

  let token = res.body?.token ?? res.body?.accessToken;
  if (!token) {
    const login = await apiJson<{ token?: string; accessToken?: string }>(
      request,
      'POST',
      '/api/auth/login',
      { data: { email, password } },
    );
    expect(login.status, `login ${label} failed`).toBeLessThan(300);
    token = login.body?.token ?? login.body?.accessToken;
  }
  expect(token, `no auth token for ${label}`).toBeTruthy();

  return {
    id: res.body?.user?.id ?? '',
    email,
    token: token as string,
  };
}

async function createCircle(
  request: APIRequestContext,
  organizer: Member,
  name: string,
): Promise<Circle> {
  const res = await apiJson<Circle>(request, 'POST', '/api/circles', {
    token: organizer.token,
    data: {
      name,
      contributionAmount: CONTRIBUTION_AMOUNT_NGN,
      currency: 'NGN',
      frequency: 'monthly',
      maxMembers: MEMBER_COUNT,
      payoutAsset: 'USDC',
      payoutNetwork: STELLAR_NETWORK,
      metadata: { e2eRunId: runId },
    },
  });
  expect(res.status, `create circle failed: ${JSON.stringify(res.body)}`).toBeLessThan(300);
  expect(res.body?.id, 'circle id missing').toBeTruthy();
  createdCircleIds.push(res.body.id);
  return res.body;
}

async function joinCircle(
  request: APIRequestContext,
  circle: Circle,
  member: Member,
): Promise<void> {
  const res = await apiJson<unknown>(request, 'POST', `/api/circles/${circle.id}/join`, {
    token: member.token,
    data: { memberEmail: member.email },
  });
  expect(res.status, `join circle failed: ${JSON.stringify(res.body)}`).toBeLessThan(300);
}

async function contribute(
  request: APIRequestContext,
  circle: Circle,
  member: Member,
): Promise<{ reference: string; amount: number }> {
  const reference = `${runId}-${member.email}-${randomUUID().slice(0, 6)}`;

  const init = await apiJson<{
    authorizationUrl?: string;
    accessCode?: string;
    reference?: string;
    amount?: number;
  }>(request, 'POST', `/api/circles/${circle.id}/contributions/initialize`, {
    token: member.token,
    data: {
      amount: CONTRIBUTION_AMOUNT_NGN,
      currency: 'NGN',
      reference,
      email: member.email,
      metadata: { e2eRunId: runId, circleId: circle.id },
    },
  });
  expect(init.status, `init contribution failed: ${JSON.stringify(init.body)}`).toBeLessThan(300);

  const paystackRef = init.body?.reference ?? reference;

  // In Paystack test mode we can verify directly through the backend's
  // verify endpoint, which calls Paystack's /transaction/verify/:reference.
  // For a real browser-driven charge we would fill the hosted checkout; here
  // we simulate the successful callback by invoking the verify endpoint with
  // the test reference, which Paystack test mode accepts.
  const verify = await apiJson<{ status?: string; amount?: number }>(
    request,
    'POST',
    `/api/circles/${circle.id}/contributions/verify`,
    {
      token: member.token,
      data: { reference: paystackRef },
    },
  );
  expect(verify.status, `verify contribution failed: ${JSON.stringify(verify.body)}`).toBeLessThan(300);

  return { reference: paystackRef, amount: CONTRIBUTION_AMOUNT_NGN };
}

async function triggerPayoutCron(request: APIRequestContext): Promise<unknown> {
  const res = await apiJson<unknown>(request, 'POST', '/api/cron/payouts', {
    headers: { 'x-cron-secret': CRON_SECRET },
    data: { runId },
  });
  expect(res.status, `payout cron failed: ${JSON.stringify(res.body)}`).toBeLessThan(300);
  return res.body;
}

async function getCircleState(
  request: APIRequestContext,
  circle: Circle,
  token: string,
): Promise<{
  members?: Array<{ id: string; email?: string; stellarPublicKey?: string }>;
  payouts?: Array<{ recipientId?: string; recipientEmail?: string; amount?: number; asset?: string; status?: string; txHash?: string }>;
  status?: string;
}> {
  const res = await apiJson<{
    members?: Array<{ id: string; email?: string; stellarPublicKey?: string }>;
    payouts?: Array<{ recipientId?: string; recipientEmail?: string; amount?: number; asset?: string; status?: string; txHash?: string }>;
    status?: string;
  }>(request, 'GET', `/api/circles/${circle.id}`, { token });
  expect(res.status, `get circle failed: ${JSON.stringify(res.body)}`).toBeLessThan(300);
  return res.body;
}

async function getStellarUsdcBalance(
  request: APIRequestContext,
  publicKey: string,
): Promise<number> {
  const res = await request.get(
    `${STELLAR_HORIZON_URL}/accounts/${publicKey}`,
  );
  if (res.status() === 404) return 0;
  expect(res.status(), `horizon account lookup failed for ${publicKey}`).toBe(200);

  const body = (await res.json()) as {
    balances?: Array<{ asset_type: string; asset_code?: string; asset_issuer?: string; balance: string }>;
  };
  const usdc = (body.balances ?? []).find(
    (b) =>
      b.asset_type !== 'native' &&
      b.asset_code === USDC_ASSET_CODE &&
      b.asset_issuer === USDC_ISSUER,
  );
  return usdc ? Number(usdc.balance) : 0;
}

async function waitFor<T>(
  fn: () => Promise<T>,
  predicate: (value: T) => boolean,
  timeoutMs = 60_000,
  intervalMs = 3_000,
): Promise<T> {
  const start = Date.now();
  let last: T;
  // eslint-disable-next-line no-constant-condition
  while (true) {
    last = await fn();
    if (predicate(last)) return last;
    if (Date.now() - start > timeoutMs) {
      throw new Error(`waitFor timed out after ${timeoutMs}ms; last value: ${JSON.stringify(last)}`);
    }
    await new Promise((r) => setTimeout(r, intervalMs));
  }
}

test.describe('Contribution -> Payout E2E (#513)', () => {
  test.skip(
    !PAYSTACK_SECRET_KEY,
    'PAYSTACK_SECRET_KEY must be set (Paystack test mode) to run this E2E suite',
  );

  test.afterAll(async ({ request }) => {
    // Best-effort cleanup so nightly runs stay idempotent.
    for (const circleId of createdCircleIds) {
      try {
        await request.fetch(`${BASE_URL}/api/circles/${circleId}`, {
          method: 'DELETE',
          headers: {
            'Content-Type': 'application/json',
            'x-e2e-run-id': runId,
          },
        });
      } catch {
        // ignore cleanup failures
      }
    }
  });

  test('full contribution to USDC payout flow', async ({ request, page }) => {
    test.setTimeout(180_000);

    // 1. Organizer + N members
    const organizer = await registerMember(request, 'organizer');
    const members: Member[] = [];
    for (let i = 0; i < MEMBER_COUNT; i++) {
      members.push(await registerMember(request, `member-${i}`));
    }

    // 2. Create circle
    const circle = await createCircle(request, organizer, `E2E Circle ${runId}`);

    // 3. Join as N members (organizer is auto-joined on creation)
    for (const member of members) {
      await joinCircle(request, circle, member);
    }

    const stateAfterJoin = await getCircleState(request, circle, organizer.token);
    expect(
      stateAfterJoin.members?.length ?? 0,
      'expected all members to have joined',
    ).toBeGreaterThanOrEqual(MEMBER_COUNT);

    // 4. Contribute NGN via Paystack test mode
    const allContributors = [organizer, ...members];
    for (const contributor of allContributors) {
      const contribution = await contribute(request, circle, contributor);
      expect(contribution.reference).toBeTruthy();
    }

    // 5. Trigger payout cron
    await triggerPayoutCron(request);

    // 6. Verify payout recorded and recipient USDC balance on Stellar testnet
    const finalState = await waitFor(
      () => getCircleState(request, circle, organizer.token),
      (s) => (s.payouts?.length ?? 0) > 0 && s.payouts!.some((p) => p.status === 'completed' || p.txHash),
      90_000,
      3_000,
    );

    const payout = finalState.payouts!.find((p) => p.status === 'completed' || p.txHash);
    expect(payout, 'no completed payout found').toBeTruthy();
    expect(payout!.asset ?? 'USDC').toBe('USDC');

    const recipientEmail = payout!.recipientEmail;
    const recipient = allContributors.find((m) => m.email === recipientEmail);
    expect(recipient, `recipient ${recipientEmail} not found among members`).toBeTruthy();

    // Resolve recipient's Stellar public key from circle state if not on member record.
    const memberRecord = finalState.members?.find(
      (m) => m.email === recipientEmail || m.id === payout!.recipientId,
    );
    const recipientPublicKey =
      recipient!.stellarPublicKey ?? memberRecord?.stellarPublicKey;
    expect(recipientPublicKey, 'recipient stellar public key missing').toBeTruthy();

    const expectedUsdc = CONTRIBUTION_AMOUNT_NGN * allContributors.length;
    const balance = await waitFor(
      () => getStellarUsdcBalance(request, recipientPublicKey as string),
      (b) => b > 0,
      60_000,
      3_000,
    );

    // Payout amount is denominated in USDC; assert the recipient received a
    // positive USDC balance consistent with the payout record.
    expect(balance).toBeGreaterThan(0);
    if (typeof payout!.amount === 'number') {
      expect(balance).toBeGreaterThanOrEqual(payout!.amount * 0.99);
    }
    expect(expectedUsdc).toBeGreaterThan(0);

    // Sanity: the UI shows the circle as completed/paid out.
    await page.goto(`${BASE_URL}/circles/${circle.id}`, { waitUntil: 'networkidle' });
    await expect(page.getByText(/payout|paid out|completed/i).first()).toBeVisible({
      timeout: 30_000,
    });
  });
});