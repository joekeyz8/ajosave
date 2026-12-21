# 0005 — On-Chain Ajo Escrow Contract

- **Status:** Accepted
- **Date:** 2025-01-15
- **Deciders:** Core engineering team
- **Related:** [0001 — Use Stellar and Soroban](./0001-use-stellar-soroban.md), [0002 — Use Paystack for NGN Payments](./0002-use-paystack-for-ngn.md)

## Context

Ajo (also known as *ajo*, *esusu*, or *adashe*) is a traditional rotating savings and credit association: a group of members each contribute a fixed amount on a fixed schedule, and on each round one member receives the entire pot. The order of recipients is agreed up front.

Running Ajo off-chain on a centralized ledger means members must trust the operator to:

1. Hold the pooled funds without absconding.
2. Pay out the correct member on the correct round.
3. Enforce the contribution schedule fairly.

Our product promise is that the group's money is not custodied by us. We therefore need an escrow that enforces the rotation rules on-chain while keeping the user experience simple enough for members who have never used a crypto wallet.

Constraints that shaped the design:

- **Trustless rotation.** Payout order and amounts must be verifiable and enforced by code, not by an operator's database.
- **Soroban contract lifecycle.** The contract lives in `contracts/ajo`. It is built with the Soroban SDK, deployed per Ajo group (or per group configuration), and its state is stored in contract storage. Contract instances are immutable in behaviour once deployed unless an explicit upgrade path exists.
- **USDC token issuer validation.** Contributions and payouts are denominated in USDC on Stellar. Stellar assets are identified by `(asset_code, issuer)`, and anyone can issue an asset called `USDC`. The contract must therefore validate the issuer against an allow-listed, admin-configured issuer address rather than trusting the asset code alone.
- **Admin-triggered payouts.** Soroban contracts cannot self-schedule. A round's payout must be submitted as a transaction by someone. We chose an admin (backend service) key to trigger payouts and round transitions, rather than requiring every member to submit transactions.
- **Missed-contribution policy.** Members may fail to contribute. The contract needs a deterministic, on-chain rule for what happens next so that disputes cannot arise.

## Decision

We implement the Ajo escrow as a Soroban smart contract in `contracts/ajo`.

### Contract responsibilities

- **Group creation.** An admin (or creator) initializes a group with: member list, contribution amount, round duration, payout order, and the USDC token contract address plus the expected issuer.
- **Token validation.** On initialization and on every token interaction, the contract asserts that the token contract's `name`/`symbol` matches USDC **and** that its issuer equals the admin-configured allow-listed issuer. A mismatch reverts the call. This prevents a malicious look-alike token from being substituted.
- **Contributions.** Each member calls `contribute(round)` (or the backend submits on their behalf with their authorization) to transfer the contribution amount into the contract. The contract records per-member, per-round contribution state.
- **Round completion and payout.** When all members have contributed for the current round, the contract marks the round complete. The admin then calls `payout(round)`, which transfers the pooled amount to the member designated for that round and advances the round counter. Payouts are idempotent per round: a second call for an already-paid round reverts.
- **Missed contributions.** If a member does not contribute before the round deadline, the contract applies the configured policy: the round can be finalized with the contributions received, the delinquent member is marked as defaulted for that round, and their payout position is either deferred to the end of the rotation or forfeited according to the group's configured `MissedContributionPolicy`. The policy is fixed at group creation so that all members consent to it up front.
- **Withdrawal / wind-down.** Once all rounds are paid, the contract is drained and can be marked closed. Any residual balance (e.g. from rounding) is returned to the group admin or split per the configured rule.

### Off-chain responsibilities

- The backend (admin) service holds the admin key and submits `payout` and round-advance transactions on a schedule driven by a cron job.
- The backend also submits `contribute` transactions on behalf of members who pay in NGN via Paystack, after the NGN payment is confirmed and converted to USDC. Members who hold USDC can contribute directly.
- The backend never holds member funds outside the contract; it only relays transactions.

## Consequences

### Positive

- **Trustless rotation.** Payout order, amounts, and round state are enforced by the contract and are publicly auditable on Stellar. Members do not need to trust the operator with custody.
- **Deterministic dispute resolution.** Missed-contribution handling is encoded in the contract and agreed at group creation, removing ambiguity.
- **Composability.** Because the escrow is a Soroban contract, future features (e.g. on-chain reputation, collateral, or secondary markets for payout positions) can build on it.

### Negative / Risks

- **Admin trust assumption.** Payouts are admin-triggered. A malicious or compromised admin key could delay payouts or refuse to advance rounds. Mitigations: the admin cannot redirect funds to an arbitrary address (the recipient is fixed by the rotation), payouts are idempotent, and the admin key is held in a hardened service with monitoring. We accept this residual liveness risk in exchange for a much simpler member experience.
- **Cron-driven payouts.** Round advancement depends on an off-chain scheduler. If the cron job fails, rounds stall even though funds are safe. We mitigate with alerting on stalled rounds and a manual admin override.
- **Upgrade and migration path.** Soroban contracts are immutable by default. We deploy a new contract version for breaking changes and provide a migration path: the old contract is drained/closed and members are migrated to the new group contract. We do not rely on in-place upgrades for the initial release; if we later adopt Soroban's contract upgrade mechanism, it will be gated behind a timelocked admin action and documented in a follow-up ADR.
- **Issuer allow-list maintenance.** If the USDC issuer changes (e.g. a new issuer contract), the allow-list must be updated via an admin transaction. This is a deliberate operational cost that buys protection against look-alike tokens.
- **Gas/fee costs.** Members or the backend pay Stellar transaction fees for contributions and payouts. For NGN users these fees are absorbed by the platform and reflected in the conversion rate.

## Alternatives Considered

- **Centralized ledger (no contract).** Simplest to build, but violates the trustless-custody promise and reintroduces operator risk.
- **Ethereum / EVM escrow.** Rejected in [ADR 0001](./0001-use-stellar-soroban.md) on cost and UX grounds for our target users.
- **Member-triggered payouts (no admin).** Removes the admin trust assumption but requires every member to be online and submit transactions, which is impractical for our NGN-first user base. Rejected for the initial release; could be revisited as an opt-in mode.
- **Per-round escrow contracts.** More granular but multiplies deployment and state-management complexity. Rejected in favour of a single contract per group.

## References

- Soroban smart contract documentation
- Stellar asset issuer model (`asset_code` + `issuer`)
- `contracts/ajo` source and tests
- [ADR 0001 — Use Stellar and Soroban](./0001-use-stellar-soroban.md)
- [ADR 0002 — Use Paystack for NGN Payments](./0002-use-paystack-for-ngn.md)