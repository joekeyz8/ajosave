# Incident Response Runbook

This covers application-level incidents (outages, degraded service, broken
user journeys) — how they're detected, how to triage them, and where to
look first. It complements, and does not replace:

- **`MAINNET_RUNBOOK.md`** — Soroban contract deployment/upgrade/rollback
  procedures on Stellar mainnet.
- **`SECURITY.md`** — how to report and handle a security vulnerability.
- **`docs/backup.md`** — database backup and restore procedure.

## How we find out

| Signal | Where it comes from | What it means |
|---|---|---|
| `:red_circle: Ajosave is DOWN` in Slack | `.github/workflows/uptime.yml` → *Health Check* job, every 5 min | `/api/health` returned a non-200 status. The app process is unreachable, crashed, or the deploy is broken. |
| `:warning: Ajosave journey probe failed` in Slack | `.github/workflows/uptime.yml` → *Synthetic Journey Probe* job, every 5 min | The app is up but a real user flow is broken: `/api/v1/health` (DB/Redis reachability), browsing open circles (`/api/v1/circles`), or the FX rate quote (`/api/fx/rate`) failed. The failed step is named in the alert. |
| Weekly restore-drill failure | `.github/workflows/restore-drill.yml` | The latest backup could not be restored or failed its sanity check — a *backup* incident, not necessarily a live-service incident, but treat as urgent (it means we currently have no verified recovery point). |
| Sentry error spike | `sentry.server.config.ts` / `sentry.client.config.ts` | Runtime exceptions in production, may precede or accompany an uptime/journey alert. |
| User/support report | Manual | Anything not caught by the above — always worth cross-checking against `/api/health` and recent deploys regardless. |

## Severity

- **SEV1** — App fully down, or funds/payment flows broken (contributions,
  payouts, USDC conversion) for all users. Page immediately, work until
  resolved or handed off.
- **SEV2** — A journey probe step is broken, or a subset of users/flows
  are affected (e.g. KYC callback failing, SMS/OTP provider down). Fix
  during business hours unless it's blocking payouts.
- **SEV3** — Degraded but non-blocking (elevated latency, a non-critical
  background job like the event indexer stalling). Track and fix, no page.

## First 10 minutes

1. **Acknowledge** the Slack alert so others know it's being worked.
2. **Confirm it's real**, not a transient blip:
   ```bash
   curl -s -o /dev/null -w "%{http_code}\n" "$NEXT_PUBLIC_APP_URL/api/health"
   curl -s "$NEXT_PUBLIC_APP_URL/api/v1/health" | jq .
   ```
   `/api/v1/health` breaks the check down by dependency (`db`, `redis`) —
   start there to narrow down what's actually failing.
3. **Check recent changes** — a new deploy is the most common cause:
   ```bash
   gh run list --workflow=staging-deploy.yml --limit 5
   gh api repos/joekeyz8/ajosave/commits?sha=main --jq '.[0:5][] | {sha:.sha[0:7], msg:.commit.message}'
   ```
4. **Check Sentry** for a correlated error spike at the same timestamp.
5. Decide: roll back the deploy, or fix forward. When in doubt, **roll
   back first, investigate after** — see below.

## Common failure modes

### `/api/health` failing (app unreachable / SEV1)

- Most likely a bad deploy or the app failed to boot. Since `instrumentation.ts`
  runs DB migrations and starts background services (Horizon stream, event
  indexer) at boot in production, a broken migration or an unhandled
  startup exception will take the whole app down — check deploy logs for
  a migration or `initializeServices()` failure first.
- Roll back to the previous deployment (see the platform's rollback/redeploy
  action for the hosting target in use) rather than debugging forward under
  a SEV1.

### Journey probe: `health` step failing but `/api/health` is fine

- `/api/v1/health` checks Postgres (`SELECT 1`) and Redis (`PING`)
  independently — the alert body / `jq .` output on that endpoint tells
  you which one. A DB failure here but not on `/api/health` usually means
  connection pool exhaustion (`DB_POOL_SIZE`, see
  `docs/environment-variables.md`) rather than the DB being fully down.

### Journey probe: `browse circles` step failing

- The public circle listing hits the DB through
  `src/server/services/circle.service.ts` and the cursor-pagination helper
  in `src/lib/pagination.ts`. Check for a bad migration or a recent change
  to that query path.

### Journey probe: `fx rate` step failing

- `src/lib/fx.ts` calls an external FX rate provider. A failure here is
  often the upstream provider being down/rate-limiting, not our own
  infra — check whether the provider has a status page before assuming
  an internal bug.

### Payments / payouts affected

- Treat as SEV1 regardless of what the uptime/journey probes say — they
  don't currently cover authenticated flows (contribution, payout,
  Paystack webhook). Check `docs/payout-queries-reference.md` and
  `docs/transactional-outbox.md` (payout/notification delivery goes
  through the outbox — a stuck outbox row means a payout notification
  was queued but not delivered, not necessarily that the payout itself
  failed).

### SMS / OTP delivery failing (Termii provider)

- If users report not receiving OTP codes, check the Termii dashboard for
  API status and quota. The SMS breaker (`smsBreaker` in
  `src/lib/circuit-breaker.ts`) will open after 5 consecutive failures —
  `grep "circuit-breaker.*sms.*OPEN" <app-logs>` to confirm.
- Termii outages are SEV2 (login is blocked but no funds are at risk).
  OTP delivery failures are logged via `src/lib/sms.ts`; check application
  logs or Sentry for `TERMII_API_KEY` auth errors or 503 responses.
- If Termii is confirmed down and the outage is prolonged, consider
  temporarily calling `smsBreaker.reset()` via the admin endpoint only
  after the provider recovers.

### Stellar / Horizon connectivity issues

- Payout calls route through `sendUsdcPayment` in `src/lib/stellar.ts`,
  wrapped by `stellarBreaker`. An open stellar circuit will block all
  USDC payouts.
- Check `https://status.stellar.org` for a network-level incident.
  Testnet and mainnet run independently — confirm the correct network is
  affected (`STELLAR_NETWORK` env var).
- To probe manually: `curl https://horizon-testnet.stellar.org/fee_stats`.
  A non-200 response confirms Horizon is down.

### Stellar / Horizon outage (payouts failing)

**Detect**
- `stellarBreaker` OPEN in logs (`grep "circuit-breaker.*stellar.*OPEN" <app-logs>`),
  Sentry spikes from `sendUsdcPayment`, or `/api/v1/health` reporting Horizon degraded.
- Confirm on `https://status.stellar.org` and with
  `curl -s -o /dev/null -w "%{http_code}" "$HORIZON_URL/fee_stats"`.
- Classify: SEV1 if mainnet payouts are blocked, SEV2 if testnet only.

**Pause scheduled payouts**
1. Stop the payout worker (scale the worker deployment to 0, or set the
   queue paused) so jobs stop burning retry attempts against a dead Horizon.
2. Leave contribution intake running — contributions are recorded in
   Postgres and are not lost.
3. Do not manually re-submit transactions; a submitted-but-unconfirmed
   transaction may still land. Check its hash on Stellar Expert first.

**Communicate**
- Post on the status page / in-app banner within 15 minutes:
  "Payouts are delayed due to a Stellar network issue. Funds are safe and
  payouts will resume automatically."
- Update every 60 minutes until resolved; notify affected circle admins.

**Recover (outbox retry path)**
1. Wait until Horizon returns 200 consistently for 5+ minutes.
2. Restart the payout worker. Failed payout/notification events in the
   transactional outbox (`src/lib/outbox.ts`) are retried with exponential
   backoff (`computeBackoffMs`) up to `OUTBOX_MAX_ATTEMPTS`.
3. Events that exhausted retries are in the dead-letter set: list them with
   `getDeadLetterEvents()` (count via `getDeadLetterCount()`), verify on-chain
   that the payout did not already settle, then `replayDeadLetterEvent(id)`.
4. Confirm the circuit breaker has closed and the dead-letter count is 0.
5. Post the all-clear and open a post-incident review.

See `docs/transactional-outbox.md` for the retry and dead-letter policy.

### Paystack gateway issues

- Failed Paystack calls are wrapped by `paystackBreaker`. An open circuit
  blocks contribution initialisation and payout verifications.
- Check `https://status.paystack.com`. For NGN contribution failures also
  check whether the `PAYSTACK_SECRET_KEY` in production is still valid
  (keys are rotated — see `docs/SECRET_ROTATION.md`).

### Paystack reconciliation failure

**What this is.** The reconciliation jobs compare our `contributions` rows
against Paystack's records and flag anything that doesn't line up. When a
run fails (job crash, Paystack API errors, or discrepancies it can't
auto-resolve), some payments are left in an **unknown state**: the user may
have been charged but our row is still `pending`, or our row says `paid`
with no matching settlement. Treat this as **SEV1** if any user has been
charged without a recorded contribution, or **SEV2** if the job failed but
no money is unaccounted for.

**Detect**

- Reconciliation job logs / alerts: `reconcile()` in
  `src/lib/reconciliation.ts` logs each discrepancy it finds and the job
  exits non-zero when unresolved discrepancies remain. Search logs for
  `reconciliation` and the discrepancy kinds below.
- Sentry: errors from `reconcile()` or `reconcileKycStatuses()`
  (`src/lib/kyc-reconciliation.ts`), or Paystack 4xx/5xx responses during a
  run.
- Discrepancy warnings emitted by `reconcile()` — the kinds are:
  - `missing_reference` — we have a contribution with a Paystack reference
    that Paystack has no record of.
  - `missing_settlement` — Paystack shows a successful charge but we have
    no settled/paid contribution for it.
  - `amount_mismatch` — the amount Paystack charged differs from our
    recorded amount (watch for kobo/naira unit mix-ups).
  - `status_mismatch` — Paystack says success/failed but our row says the
    opposite.
  - `orphan_settlement` — a Paystack settlement with no matching
    contribution row at all.
  - `duplicate_reference` — the same Paystack reference appears on more
    than one contribution row.
- KYC side: `reconcileKycStatuses()` flags users whose KYC status differs
  from Paystack's (e.g. verified with Paystack but still `pending` here).
  These don't move money but block payouts — handle them in the same pass.
- User/support reports of "I was debited but my contribution isn't
  showing" are the clearest signal of an unknown-state payment.

**First 10 minutes**

1. Acknowledge the alert and confirm the job actually failed (not a
   transient Paystack blip):
   ```bash
   # recent reconciliation runs and their exit status
   gh run list --workflow=reconciliation.yml --limit 5
   # or, if the job runs in-app, grep the app logs
   grep -E "reconciliation|missing_settlement|orphan_settlement" <app-logs> | tail -50
   ```
2. Check `https://status.paystack.com` and confirm the
   `PAYSTACK_SECRET_KEY` in production is still valid (see
   `docs/SECRET_ROTATION.md`) — an invalid/rotated key makes every
   verification fail and looks like mass `missing_reference`.
3. **Do not re-run the job blindly** and do not manually mark contributions
   as paid until you've listed the affected rows (below). Re-running is
   safe (it's idempotent) but you want the discrepancy list captured first
   for the finance team.

**Manual reconciliation steps**

1. **List the affected contributions.** Replace the window with the period
   the failed run covered:
   ```sql
   -- contributions stuck pending with a Paystack reference in the window
   SELECT id, user_id, circle_id, amount, status, paystack_reference,
          created_at, updated_at
   FROM contributions
   WHERE status = 'pending'
     AND paystack_reference IS NOT NULL
     AND created_at >= now() - interval '24 hours'
   ORDER BY created_at;

   -- duplicate references (duplicate_reference)
   SELECT paystack_reference, count(*) AS n
   FROM contributions
   WHERE paystack_reference IS NOT NULL
   GROUP BY paystack_reference
   HAVING count(*) > 1;

   -- paid rows with no settlement recorded (missing_settlement)
   SELECT c.id, c.paystack_reference, c.amount, c.status
   FROM contributions c
   LEFT JOIN paystack_settlements s
     ON s.reference = c.paystack_reference
   WHERE c.status = 'paid' AND s.id IS NULL;
   ```
   (Table/column names above match the schema used by
   `src/lib/reconciliation.ts`; adjust if the schema has drifted.)

2. **Verify each reference against Paystack** using the transaction verify
   endpoint, one reference at a time:
   ```bash
   curl -s -H "Authorization: Bearer $PAYSTACK_SECRET_KEY" \
     "https://api.paystack.co/transaction/verify/<reference>" | jq \
     '{status: .data.status, amount: .data.amount, reference: .data.reference, paid_at: .data.paid_at}'
   ```
   Compare `amount` (in kobo) and `status` against our row to classify the
   discrepancy:
   - Paystack `success`, we're `pending` → `missing_settlement` /
     `status_mismatch`: safe to mark paid once verified.
   - Paystack `failed`/`abandoned`, we're `paid` → `status_mismatch`:
     escalate to finance before reversing.
   - Amount differs → `amount_mismatch`: **do not auto-fix**, escalate.
   - No Paystack record → `missing_reference`: check for a typo'd or
     reused reference; escalate if the user says they were debited.
   - No matching row → `orphan_settlement`: escalate to finance.

3. **Apply fixes only for the unambiguous cases** (Paystack `success` +
   matching amount + our row `pending`). Prefer re-running the
   reconciliation job with the fix path enabled over hand-editing rows; if
   you must update directly, do it in a transaction and record the
   reference and operator in the audit log. Never delete contribution rows.

4. **KYC mismatches:** run `reconcileKycStatuses()` (or re-trigger the KYC
   reconciliation job) once Paystack is healthy; confirm no users remain
   with a Paystack-verified status that is still `pending` locally.

5. **Confirm clean:** re-run reconciliation and verify it exits 0 with no
   remaining discrepancies, and that the dead-letter/outbox counts are 0
   (see `docs/transactional-outbox.md`).

**Escalation path**

- **On-call engineer** — owns the incident, runs the queries above, and
  decides SEV1 vs SEV2.
- **Finance team** — must be looped in for any `amount_mismatch`,
  `orphan_settlement`, `duplicate_reference`, or any case where a user was
  debited without a recorded contribution. Finance approves any reversal
  or manual credit; engineering does not reverse money unilaterally.
- **Paystack support** (`support@paystack.com`, or the dashboard support
  chat) — escalate when the verify endpoint disagrees with the dashboard,
  when settlements are missing on their side, or when a reference can't be
  found. Include the reference(s), amount, timestamp, and our merchant
  account.
- Post updates in the incident Slack channel every 30 minutes for SEV1.

**Communicating to affected users**

Notify only users whose payment was in an unknown state, once finance has
confirmed the resolution. Use the support email / in-app notification
channel; do not include internal reference IDs beyond the user's own
transaction reference.

- While investigating (if the delay is visible):
  > We're aware some recent Paystack payments aren't showing up on your
  > account yet. Your money is safe — we're reconciling these with
  > Paystack and will update your contribution automatically. No action is
  > needed from you.

- After resolution (payment confirmed):
  > Your payment (reference `<reference>`) has been confirmed and your
  > contribution is now recorded. Sorry for the delay.

- After resolution (payment could not be confirmed / refund due):
  > We couldn't confirm your payment (reference `<reference>`) with
  > Paystack. Our finance team is processing a refund/reversal and will
  > contact you within 2 business days. You will not be charged twice.

**Dry-run with the finance team**

This runbook is exercised in a dry-run with the finance team before it is
considered current: run the queries above against a staging/read-replica
dataset, walk through one synthetic discrepancy of each kind
(`missing_reference`, `missing_settlement`, `amount_mismatch`,
`status_mismatch`, `orphan_settlement`, `duplicate_reference`), and
confirm the escalation and user-communication steps with finance. Record
the date and any changes to the queries in the postmortem.

### Backup restore drill failed
=======

- Not a live incident, but fix same-day: rerun
  `gh workflow run restore-drill.yml`, and if it fails again, follow
  `docs/backup.md` to manually verify the latest S3 backup exists and is
  restorable. Until it's green again, treat backups as unverified.

## Escalation / comms

- For a SEV1, post an update in the incident Slack channel at least every
  30 minutes even if there's no new information ("still investigating,
  suspect X").
- If a security angle is suspected (unauthorized access, data exposure),
  stop and follow `SECURITY.md` instead — do not discuss details in a
  public channel.

## After the incident

- Once resolved, confirm both uptime workflow jobs are green:
  `gh run list --workflow=uptime.yml --limit 2`.
- Write a short postmortem: what broke, what the first signal was
  (health check vs. journey probe vs. user report), time to detect, time
  to resolve, and one concrete follow-up (e.g. "add a journey probe step
  for X" or "alert on Y before it becomes a full outage").
