# Mainnet Runbook

Operational procedures for deploying and running Ajosave on mainnet.

## Key Signing Policy

All privileged operations (contract upgrades, treasury withdrawals, parameter changes) must be authorized by signatures that satisfy the policy below. The policy is enforced on-chain by the `KeySigningPolicy` contract and mirrored off-chain by the operations tooling.

### Key roles

| Role | Purpose | Threshold | Key type |
|------|---------|-----------|----------|
| `ADMIN` | Contract upgrades, policy changes | 2-of-3 | Hardware wallet (Ledger/Trezor) |
| `TREASURY` | Withdrawals above the daily limit | 3-of-5 | Hardware wallet |
| `OPERATOR` | Routine parameter updates, pauses | 1-of-2 | Hardware wallet |

- Keys are generated and stored exclusively on hardware wallets. No hot keys may hold an `ADMIN` or `TREASURY` role.
- Each signer is a distinct individual; no single person may hold more than one key in the same role.
- Key rotation requires an `ADMIN`-threshold signature and a 48-hour timelock before the new key set becomes active.

### Signing workflow

1. The proposer builds the transaction and computes the canonical payload hash (`keccak256` of the ABI-encoded call, chain id, and nonce).
2. The payload hash is distributed to the required signers out-of-band (encrypted channel). Signers independently verify the decoded call against the intended operation before signing.
3. Signatures are collected and submitted to `KeySigningPolicy.execute`. The contract validates:
   - the signer set matches the active key set for the role,
   - the number of valid signatures meets the role threshold,
   - the nonce has not been used (replay protection),
   - the payload hash matches the submitted call data.
4. On success the operation executes and the nonce is consumed. On failure the transaction reverts and no state changes.

### Validation and authorization

- Every privileged entry point calls `KeySigningPolicy.requireAuthorized(role, payloadHash, signatures)` before mutating state.
- Signatures from keys not in the active set for the role are rejected.
- Duplicate signatures from the same signer are rejected.
- Expired or not-yet-active keys (during rotation timelock) are rejected.

### Failure and retry handling

- A reverted signing transaction consumes no nonce; the operation may be retried with a corrected payload or additional signatures.
- If a signer is unavailable, the operation waits for the threshold rather than lowering it. Thresholds may only be changed via the `ADMIN` policy-change flow.
- If a key is suspected compromised, immediately initiate emergency rotation: pause privileged operations, rotate the affected role's key set, and re-verify outstanding proposals.

### Boundary cases

- Nonce gaps: nonces are strictly sequential per role; a gap indicates a dropped or replayed submission and must be investigated before proceeding.
- Threshold edge: exactly-threshold signatures are valid; below-threshold reverts.
- Zero-value or no-op calls still require full authorization.
- Chain-id mismatch (cross-chain replay) is rejected by the payload hash binding.

### Observability

- Emit `SignatureCollected`, `PolicyExecuted`, and `PolicyRejected` events from `KeySigningPolicy`.
- Alert on: any `PolicyRejected` event, repeated failed signing attempts (>3 in 10 minutes), and any key rotation initiation.
- Dashboards track signing latency, rejection rate, and active key-set version.

### CI enforcement

- `ci/key-signing-policy` runs the policy unit and integration tests (threshold, replay, rotation, boundary cases) on every pull request.
- A static scan verifies no privileged entry point bypasses `requireAuthorized`.
- Merges to `main` are blocked if either check fails.

## Deployment

See `DEPLOYMENT.md` for the deployment sequence.

## Stellar / Soroban Circuit Breakers

All Horizon (`src/lib/stellar.ts`) and Soroban RPC (`src/lib/soroban.ts`) calls run
through the `stellarBreaker` and `sorobanBreaker` singletons in `src/lib/circuit-breaker.ts`.

- **Threshold:** the circuit opens after 5 consecutive failures (e.g. Horizon 503s).
- **Open state:** calls fail fast with `CircuitOpenError` for 60 s, then one probe call is allowed (HALF_OPEN). A successful probe closes the circuit; a failed one re-opens it.
- **Fallback:** while open, write operations are not dropped:
  - `sendUsdcPayment` queues a `stellar.payment.deferred` outbox event.
  - `invokeContractPayout` queues a `soroban.payout.deferred` outbox event.
  The outbox processor (`POST /api/v1/cron/process-outbox`) replays them with exponential backoff; if the circuit is still open the event is retried, and after `OUTBOX_MAX_ATTEMPTS` it moves to the dead-letter queue (`/api/v1/admin/outbox/dead-letter`) for manual replay.
- **Reads:** `getUsdcBalance` returns `"0"` while open; `getContractEvents` throws and the indexer retries on its next run.
- **Operator action:** check Horizon/RPC status, then monitor the outbox backlog. Do not manually resubmit deferred payments — replay dead-letter events instead to avoid double payouts.

## Payout Insufficient Funds Recovery

When the contract's USDC balance is zero (or lower than the requested payout) at the time `payout` is called, the contract returns an `InsufficientFunds` error instead of panicking or silently succeeding. The payout service (`src/services/payout.service.ts`) treats this as a hard failure: it raises an alert and does **not** write a payout record to the database, so the payout can be safely retried once the contract is funded.

### 1. Confirm the failure and the contract balance

1. Check the alert channel for `PayoutInsufficientFunds` (emitted by `payout.service.ts`). The alert includes the payout id, amount, and contract address.
2. Confirm the contract's USDC balance is zero or below the requested amount:
   - Query the token contract's `balance` for the payout contract address via Soroban RPC (`getUsdcBalance` / `src/lib/soroban.ts`), or
   - Inspect the `InsufficientFunds` error in the transaction simulation / failed invocation logs.
3. Verify no payout record was written for the affected payout id (`payouts` table). If a record exists, stop and escalate — the idempotency guard has been bypassed.

### 2. Identify the cause

| Symptom | Likely cause | Action |
|---------|--------------|--------|
| Balance is zero and there are unexpected outbound transfers in contract events | Accidental drain (compromised key or mis-issued payout) | Treat as a security incident: pause payouts, initiate emergency key rotation (see Key Signing Policy), then continue with step 3. |
| Balance is zero and the token address configured on the contract does not match the mainnet USDC issuer/asset | Misconfigured token | Do **not** top up. Escalate to `ADMIN` to correct the token configuration via the signed policy flow. |
| Balance is zero and a scheduled treasury top-up is missing or failed | Failed top-up | Re-run the treasury top-up (step 3) and check the top-up job logs. |
| Balance is non-zero but below the payout amount | Under-funded contract | Top up by at least the shortfall plus a buffer (step 3). |

### 3. Top up the contract's USDC balance

1. Compute the shortfall: `requested amount - current contract balance`, plus an operational buffer.
2. Submit a treasury transfer of USDC to the payout contract address. Withdrawals above the daily limit require the `TREASURY` 3-of-5 signing threshold (see Key Signing Policy).
3. Wait for the transfer to be confirmed on-chain and re-query the contract balance to confirm it covers the pending payout.

### 4. Re-trigger the payout safely

- Because no DB record was written, the payout remains in its pre-payout state and can be re-triggered through the normal payout flow (or the admin retry endpoint) once the balance is confirmed.
- The payout service is idempotent per payout id: re-triggering a payout that already succeeded is a no-op, so a retry cannot double-pay.
- Do **not** manually invoke `payout` on the contract outside the service — doing so bypasses the idempotency guard and the DB record.

### 5. Verify recovery

- Confirm the retried payout succeeds and exactly one payout record exists for the payout id.
- Confirm the contract balance decreased by the payout amount and the recipient received the USDC.
- Confirm no further `PayoutInsufficientFunds` alerts fire for the payout.
- If the cause was an accidental drain or misconfiguration, keep payouts paused until the incident is closed and the root cause is documented.
