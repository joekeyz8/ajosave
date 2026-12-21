# 0002. Use Paystack for NGN On/Off-Ramp Payments

- **Status:** Accepted
- **Date:** 2025-01-15
- **Deciders:** Core maintainers
- **Consulted:** Payments and backend contributors
- **Informed:** All contributors

## Context and Problem Statement

Users need to fund their Stellar wallets with Nigerian Naira (NGN) and withdraw NGN back to their bank accounts. The platform must support local payment rails that are widely used in Nigeria, handle NGN natively, and provide a reliable mechanism for reconciling incoming and outgoing payments against on-chain transactions.

Which payment provider should we integrate for NGN on/off-ramp flows?

## Decision Drivers

- Native support for NGN and Nigerian bank transfers
- Broad adoption and reliability of local payment rails
- Webhook-based notifications for asynchronous payment events
- Developer experience, documentation, and sandbox/test mode
- Regulatory and compliance posture in Nigeria
- Cost per transaction and settlement timelines
- Ability to reconcile payments programmatically

## Considered Options

1. **Paystack** — Nigerian payment processor with NGN support, bank transfer rails, and webhooks
2. **Flutterwave** — Multi-currency African payment processor
3. **Direct bank integrations** — Integrate with individual Nigerian banks or NIBSS directly
4. **Crypto-only on-ramp** — Require users to acquire NGN-pegged assets elsewhere

## Decision Outcome

Chosen option: **Paystack**, because it provides first-class NGN support, widely used local payment rails (bank transfer, card), reliable webhook notifications for reconciliation, and strong developer documentation with a sandbox environment. It lets us focus on the Stellar/Soroban integration rather than building and maintaining direct bank integrations.

### Positive Consequences

- Fast integration path with well-documented REST API and webhooks
- Native NGN handling avoids currency conversion complexity
- Webhook events enable automated reconciliation of deposits and withdrawals
- Sandbox mode supports local development and testing
- Broad user familiarity with Paystack-hosted payment flows

### Negative Consequences

- Introduces a third-party provider dependency for a critical money-movement path
- Outages or API changes at Paystack directly affect on/off-ramp availability
- Requires secure management of API keys and webhook signing secrets
- Reconciliation logic must handle webhook retries, duplicates, and out-of-order events
- Provider fees and settlement timelines affect user experience and economics

## Pros and Cons of the Options

### Paystack

- Good: Native NGN support and local bank rails
- Good: Webhook-based event notifications
- Good: Sandbox and clear API documentation
- Bad: Single-provider dependency for NGN flows
- Bad: Requires careful secret management and webhook verification

### Flutterwave

- Good: Multi-currency and multi-country support
- Good: Webhook support
- Bad: More complex configuration for an NGN-only initial scope
- Bad: Additional overhead if only NGN is needed initially

### Direct bank integrations

- Good: No intermediary provider fees
- Bad: High integration and maintenance burden per bank
- Bad: Significant compliance and operational overhead
- Bad: Slow to deliver and hard to test

### Crypto-only on-ramp

- Good: No fiat provider dependency
- Bad: Poor user experience for users holding NGN in bank accounts
- Bad: Does not satisfy the requirement for NGN on/off-ramp

## Implementation Notes

- **Reconciliation flow:** Incoming payments are confirmed via Paystack webhooks; each event is verified using the webhook signature and matched to an internal payment record before crediting the user's Stellar wallet. Outgoing withdrawals are initiated via the Paystack API and finalized on webhook confirmation.
- **Idempotency:** Webhook handlers must be idempotent and tolerate retries and duplicate deliveries.
- **Secret management:** Paystack API keys and webhook signing secrets are stored in environment/secret management and never committed to the repository. Separate credentials are used for test and production environments.
- **Failure handling:** Failed or reversed payments are recorded and surfaced for manual review; reconciliation jobs periodically check for missed webhook events.

## Links

- Paystack API documentation: https://paystack.com/docs/api/
- Related ADRs: [0001. Record Architecture Decisions](0001-record-architecture-decisions.md)
- Contributing guide: [CONTRIBUTING.md](../../CONTRIBUTING.md)