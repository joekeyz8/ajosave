# ADR 0001: Build on Stellar/Soroban Rather Than Ethereum

- **Status:** Accepted
- **Date:** 2025-01-15
- **Deciders:** Core engineering team
- **Technical Story:** Initial platform architecture

## Context

We are building a payments and remittance platform targeting users in West Africa, with a primary focus on Nigeria. The platform requires a programmable settlement layer that can:

- Move stablecoin value (primarily USDC) at very low cost per transaction
- Settle quickly enough for everyday consumer payments
- Integrate with local fiat rails (e.g. Paystack for NGN)
- Be accessible to users who are highly price-sensitive and often on low-end mobile devices

We evaluated Ethereum (and EVM-compatible L2s) against Stellar and its smart contract platform, Soroban.

Key considerations:

1. **Transaction fees.** Ethereum mainnet fees are prohibitive for micro-payments and remittances. Even on L2s, fees and bridging complexity add friction for a consumer product. Stellar's base fee is a fraction of a cent, which is essential for small transfers.
2. **USDC liquidity.** Stellar has a long-standing, native USDC presence with deep on/off-ramp liquidity and established anchors in the region. This reduces the need to bootstrap liquidity from scratch.
3. **Finality and speed.** Stellar closes ledgers in roughly 5 seconds with deterministic finality, which fits the UX expectations of a payment product better than probabilistic finality.
4. **User base and ecosystem.** Stellar has an existing footprint in West Africa, including anchors, wallets, and remittance corridors, which lowers integration and go-to-market costs.
5. **Smart contract capability.** Soroban provides a modern, Rust-based smart contract environment with predictable resource metering, which is sufficient for our escrow, settlement, and payout logic.

## Decision

We will build the on-chain components of the platform on **Stellar**, using **Soroban** for smart contracts.

Specifically:

- Settlement and stablecoin transfers use Stellar's native asset and payment operations.
- Business logic that requires programmability (escrow, conditional payouts, fee logic) is implemented as Soroban contracts written in Rust.
- Fiat on/off-ramps are handled off-chain via Paystack and other local providers, with Stellar as the settlement layer.

## Consequences

### Positive

- **Low, predictable fees** make micro-payments and high-frequency transfers economically viable.
- **Fast finality** (~5 seconds) supports a responsive payment UX.
- **Existing USDC liquidity and anchors** in West Africa reduce ramp-up effort.
- **Rust-based contracts** give us memory safety and a strong type system for financial logic.
- **Resource metering** in Soroban makes contract execution costs predictable.

### Negative / Trade-offs

- **Smaller developer ecosystem.** Soroban tooling, libraries, and community resources are less mature than the EVM ecosystem. Hiring and onboarding may take longer.
- **Rust learning curve.** Contributors unfamiliar with Rust face a steeper ramp than with Solidity.
- **Fewer audited building blocks.** There are fewer battle-tested, audited contract libraries (e.g. token standards, access control) compared to EVM; we may need to build or audit more ourselves.
- **Tooling gaps.** Local development, testing, and debugging tooling for Soroban is still evolving and may require workarounds.
- **Ecosystem lock-in.** Moving to another chain later would require rewriting contracts and re-integrating liquidity.

### Mitigations

- Keep contract logic small and well-tested; prefer native Stellar operations where possible.
- Document Soroban setup and testing in the contributor docs.
- Isolate chain-specific code behind clear interfaces so off-chain services are not tightly coupled to Stellar.

## Alternatives Considered

- **Ethereum mainnet:** Rejected due to high fees and slow finality for consumer payments.
- **EVM L2s (e.g. Optimism, Base, Polygon):** Lower fees than mainnet, but still higher and less predictable than Stellar for micro-payments, plus bridging and liquidity bootstrapping overhead.
- **Other low-fee chains:** Considered, but lacked Stellar's combination of native USDC liquidity, regional anchor presence, and deterministic fast finality.

## References

- Stellar documentation: https://developers.stellar.org
- Soroban documentation: https://soroban.stellar.org
- Circle USDC on Stellar: https://www.circle.com