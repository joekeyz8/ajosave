# Ajo Contract — Developer Guide

For contributors changing or operating the `stellar-ajo` Soroban contract.
For what the contract does and its trust model, read [README.md](./README.md).
For event payload shapes, see [EVENTS.md](./EVENTS.md). For the two-step upgrade
flow, see [UPGRADE.md](./UPGRADE.md). For cost numbers, see [BENCHMARKS.md](./BENCHMARKS.md).
For the storage schema and migration history, see [STORAGE_LAYOUT.md](./STORAGE_LAYOUT.md).

The Cargo workspace root is `contracts/` (not `contracts/ajo/`). Run all Cargo and
`stellar` build/test commands from `contracts/`.

---

## 1. Toolchain setup

| Tool | Version | Notes |
|------|---------|-------|
| Rust | `1.81.0` | Pinned in `contracts/rust-toolchain.toml`, which also adds the `wasm32-unknown-unknown` target. `rustup` picks it up automatically inside `contracts/`. |
| Stellar CLI | current release | Provides `stellar contract build`, `upload`, `deploy`, `invoke`. |
| `soroban-sdk` | `21.0.0` | Declared in `contracts/ajo/Cargo.toml`. Do not bump it casually; it changes ledger cost and host behaviour. |

```bash
# Rust (rustup reads rust-toolchain.toml on first use inside contracts/)
curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh
cd contracts
rustup show              # confirms 1.81.0 and wasm32-unknown-unknown

# Stellar CLI
cargo install --locked stellar-cli
stellar --version
```

Verify the setup by building (section 2) before you change anything.

---

## 2. Build

From `contracts/`:

```bash
stellar contract build --package stellar-ajo
# Output: contracts/target/wasm32-unknown-unknown/release/stellar_ajo.wasm
```

The repo also exposes this as `npm run contract:build` from the project root, which
runs `cd contracts && stellar contract build`. CI (`.github/workflows/contract-wasm-release.yml`)
builds the same package.

Plain `cargo build --target wasm32-unknown-unknown --release --package stellar-ajo` produces the same
artefact. Use the Stellar CLI build when you need output that matches what gets deployed.

---

## 3. Test

From `contracts/`:

```bash
# Unit, lifecycle, policy, hardening and integration tests
cargo test --package stellar-ajo

# Property-based fuzz-style tests (same filter CI uses)
cargo test --package stellar-ajo fuzz -- --nocapture

# Cost benchmarks (CI job "Soroban Cost Benchmarks")
cargo test --package stellar-ajo bench -- --nocapture

# Single test by name
cargo test --package stellar-ajo test_contribution_storage_uses_temporary
```

Test modules live in `contracts/ajo/src/`: `lifecycle_tests.rs`, `policy_tests.rs`,
`hardening_tests.rs`, `integration_tests.rs`, `fuzz_tests.rs`, `benchmarks.rs`.
Standalone libFuzzer targets are in `contracts/ajo/fuzz/fuzz_targets/` (crate `ajo-fuzz`).

Fuzz and benchmark output is what `EVENTS.md` and `BENCHMARKS.md` describe; if you change
a cost-sensitive path, re-run the bench filter and update `BENCHMARKS.md`.

---

## 4. Deploy to testnet

```bash
# 1. Create and fund a deployer identity on testnet (one time)
stellar keys generate deployer --network testnet --fund

# 2. Upload the WASM. This returns a hash; it does not create a contract.
WASM_HASH=$(stellar contract upload \
  --network testnet \
  --source deployer \
  --wasm target/wasm32-unknown-unknown/release/stellar_ajo.wasm)

# 3. Deploy an instance from the uploaded hash and capture the contract ID
CONTRACT_ID=$(stellar contract deploy \
  --network testnet \
  --source deployer \
  --wasm-hash "$WASM_HASH")

echo "$CONTRACT_ID"   # export as STELLAR_AJO_CONTRACT_ID for the backend
```

`deploy` alone does not initialise the circle. Call `initialize` next (section 5).
Do not run `initialize` against a contract ID you have not just deployed, and never reuse
a deployer key on mainnet. Mainnet has its own checklist: `MAINNET_DEPLOY_CHECKLIST.md`.

---

## 5. CLI reference: every entry point

Conventions used below:

- `$CONTRACT_ID` is the deployed contract. `$ADMIN`, `$MEMBER_1` etc. are Stellar addresses (`G...`).
- Read-only calls need no `--source`. State-changing calls need `--source <identity>` that signs for the
  required address.
- Vectors and `BytesN` are passed as JSON or hex on the CLI.
- Amounts are in stroops (1 USDC = `10000000`).

Shared prefix, omitted from the examples below:

```bash
stellar contract invoke --id "$CONTRACT_ID" --network testnet [--source <identity>] -- <fn> [args]
```

### Lifecycle

**`initialize(admin, token, expected_issuer, contribution_amount, max_members, cycle_interval_secs)`**
Admin-signed, one-time. `max_members` is 2–20. `cycle_interval_secs` must be between
`86400` (1 day) and `31536000` (365 days).

```bash
stellar contract invoke --id "$CONTRACT_ID" --network testnet --source admin -- initialize \
  --admin "$ADMIN" \
  --token "$USDC_CONTRACT" \
  --expected_issuer "$USDC_ISSUER" \
  --contribution_amount 10000000 \
  --max_members 3 \
  --cycle_interval_secs 2592000
```

**`join(member)`** — member-signed. Transfers the first contribution and records it for cycle 1.
The last member to join starts the circle.

```bash
stellar contract invoke --id "$CONTRACT_ID" --network testnet --source member1 -- join \
  --member "$MEMBER_1"
```

**`contribute(member, amount)`** — member-signed. `amount` must be the configured contribution.

```bash
stellar contract invoke --id "$CONTRACT_ID" --network testnet --source member1 -- contribute \
  --member "$MEMBER_1" \
  --amount 10000000
```

**`payout()`** — admin-signed. Only valid once `next_payout_time` has passed.

```bash
stellar contract invoke --id "$CONTRACT_ID" --network testnet --source admin -- payout
```

**`set_payout_order(order)`** — admin-signed, before the circle starts. `order` is a permutation
of `0..max_members`.

```bash
stellar contract invoke --id "$CONTRACT_ID" --network testnet --source admin -- set_payout_order \
  --order '[2,0,1]'
```

**`configure_payout_multisig(payout_threshold, signers, required)`** — admin-signed. Must be called before the
circle starts. Stores the threshold, signer list and required approval count (`1..=len(signers)`, no duplicates).

```bash
stellar contract invoke --id "$CONTRACT_ID" --network testnet --source admin -- configure_payout_multisig \
  --payout_threshold 30000000 \
  --signers '["'"$SIGNER_1"'","'"$SIGNER_2"'"]' \
  --required 2
```

**`approve_payout(signer)`** — signer-signed. Records an approval for the current cycle's pending payout. The
pending approval expires 48 hours after the first signature.

```bash
stellar contract invoke --id "$CONTRACT_ID" --network testnet --source signer1 -- approve_payout \
  --signer "$SIGNER_1"
```

**`get_payout_approval(cycle) → Option<(u32, u64)>`** — read-only. Approval count and expiry for a cycle.

```bash
stellar contract invoke --id "$CONTRACT_ID" --network testnet -- get_payout_approval --cycle 1
```

> `set_payout_lock` is **not** a deployed entry point. It is `#[cfg(test)]` only and exists to simulate
> re-entrancy in tests, so it has no CLI example.

### Read-only state

**`get_state() → (current_cycle, max_members, next_payout_time, completed, paused)`**

```bash
stellar contract invoke --id "$CONTRACT_ID" --network testnet -- get_state
```

**`get_circle_state() → CircleState`** — single snapshot for indexers (status, members, admin, token).

```bash
stellar contract invoke --id "$CONTRACT_ID" --network testnet -- get_circle_state
```

**`get_members()`**, **`get_payout_order()`**, **`get_token()`**

```bash
stellar contract invoke --id "$CONTRACT_ID" --network testnet -- get_members
stellar contract invoke --id "$CONTRACT_ID" --network testnet -- get_payout_order
stellar contract invoke --id "$CONTRACT_ID" --network testnet -- get_token
```

**`get_contribution_status(cycle) → Vec<(Address, bool)>`** — who has paid for a cycle.

```bash
stellar contract invoke --id "$CONTRACT_ID" --network testnet -- get_contribution_status --cycle 1
```

**`check_invariants() → (i128, i128, i128)`** — compares the contract's token balance with what it
should hold. Use this in reconciliation scripts.

```bash
stellar contract invoke --id "$CONTRACT_ID" --network testnet -- check_invariants
```

**`get_reputation(member) → u32`** and **`get_reputation_stats(member) → (u32, u32, u32, u32)`**

```bash
stellar contract invoke --id "$CONTRACT_ID" --network testnet -- get_reputation --member "$MEMBER_1"
stellar contract invoke --id "$CONTRACT_ID" --network testnet -- get_reputation_stats --member "$MEMBER_1"
```

**`get_missed_policy()`**, **`get_missed_contributions(member)`**, **`is_suspended(member)`**

```bash
stellar contract invoke --id "$CONTRACT_ID" --network testnet -- get_missed_policy
stellar contract invoke --id "$CONTRACT_ID" --network testnet -- get_missed_contributions --member "$MEMBER_1"
stellar contract invoke --id "$CONTRACT_ID" --network testnet -- is_suspended --member "$MEMBER_1"
```

### Missed contributions

**`set_missed_policy(max_missed)`** — admin-signed. Misses allowed before suspension (default `1`).

```bash
stellar contract invoke --id "$CONTRACT_ID" --network testnet --source admin -- set_missed_policy \
  --max_missed 2
```

**`reinstate_member(member)`** — admin-signed. Clears suspension.

```bash
stellar contract invoke --id "$CONTRACT_ID" --network testnet --source admin -- reinstate_member \
  --member "$MEMBER_1"
```

### Certificates

**`set_certificate_config(certificate_contract, circle_id)`** — admin-signed. `circle_id` is `BytesN<32>` as hex.

```bash
stellar contract invoke --id "$CONTRACT_ID" --network testnet --source admin -- set_certificate_config \
  --certificate_contract "$CERT_CONTRACT" \
  --circle_id "$CIRCLE_ID_HEX"
```

### Admin and pause

**`propose_admin(new_admin)`** / **`accept_admin()`** — two-step admin transfer. Proposed by the current
admin; accepted by the new admin.

```bash
stellar contract invoke --id "$CONTRACT_ID" --network testnet --source admin -- propose_admin \
  --new_admin "$NEW_ADMIN"
stellar contract invoke --id "$CONTRACT_ID" --network testnet --source new_admin -- accept_admin
```

**`set_ttl_config(threshold, extend_to)`** — admin-signed. Both values must be at least one day of ledgers
(`17280`), and `threshold <= extend_to`.

```bash
stellar contract invoke --id "$CONTRACT_ID" --network testnet --source admin -- set_ttl_config \
  --threshold 17280 \
  --extend_to 604800
```

**`set_pause_signers(signers, threshold)`** — admin-signed. Sets the multisig allowed to pause.

```bash
stellar contract invoke --id "$CONTRACT_ID" --network testnet --source admin -- set_pause_signers \
  --signers '["'"$SIGNER_1"'","'"$SIGNER_2"'"]' \
  --threshold 2
```

**`pause(approvers)`** — requires `threshold` approvals from the pause signers.

```bash
stellar contract invoke --id "$CONTRACT_ID" --network testnet --source signer1 -- pause \
  --approvers '["'"$SIGNER_1"'","'"$SIGNER_2"'"]'
```

**`set_guardian(guardian)`** — admin-signed. Sets the address allowed to call `emergency_pause`.

```bash
stellar contract invoke --id "$CONTRACT_ID" --network testnet --source admin -- set_guardian \
  --guardian "$GUARDIAN"
```

**`emergency_pause()`** — guardian-signed. Pauses for `EMERGENCY_PAUSE_TTL_SECS` (24 h) unless a
multisig `pause` confirms it.

```bash
stellar contract invoke --id "$CONTRACT_ID" --network testnet --source guardian -- emergency_pause
```

**`unpause()`** — admin-signed.

```bash
stellar contract invoke --id "$CONTRACT_ID" --network testnet --source admin -- unpause
```

### Upgrades and migration

Upgrades are a two-step, timelocked flow (48 h). Full procedure and rollback notes are in
[UPGRADE.md](./UPGRADE.md). Summary:

**`propose_upgrade(new_wasm_hash)`** — admin-signed. Starts the timelock.

```bash
stellar contract invoke --id "$CONTRACT_ID" --network testnet --source admin -- propose_upgrade \
  --new_wasm_hash "$WASM_HASH"
```

**`cancel_upgrade()`** — admin-signed. Cancels a pending proposal.

```bash
stellar contract invoke --id "$CONTRACT_ID" --network testnet --source admin -- cancel_upgrade
```

**`upgrade(new_wasm_hash)`** — admin-signed. Executes after the timelock has elapsed.

```bash
stellar contract invoke --id "$CONTRACT_ID" --network testnet --source admin -- upgrade \
  --new_wasm_hash "$WASM_HASH"
```

**`migrate()`** — admin-signed. Runs the storage migration for the new `STORAGE_VERSION`
(see [STORAGE_LAYOUT.md](./STORAGE_LAYOUT.md#migration-history)).

```bash
stellar contract invoke --id "$CONTRACT_ID" --network testnet --source admin -- migrate
```

---

## 6. Storage layout and TTL model

The contract uses three storage types. The authoritative key list is in
[STORAGE_LAYOUT.md](./STORAGE_LAYOUT.md); this section explains the model.

| Storage | Holds | Extended by | TTL behaviour (from `lib.rs` constants) |
|---------|-------|-------------|-----------------------------------------|
| **Instance** | Config (`Admin`, `Token`, `ContributionAmount`, `MaxMembers`, `Members`, `PayoutOrder`, `CurrentCycle`, `NextPayoutTime`, `Completed`, `Paused`, `PayoutLock`, …) | Almost every entry point calls `extend_instance_ttl` | Extended when remaining TTL drops below 1 day (`INSTANCE_LIFETIME_THRESHOLD`) to 7 days (`INSTANCE_BUMP_AMOUNT`). Admin can change via `set_ttl_config`. |
| **Temporary** | `Contributions(member, cycle)` flags | Written on `contribute`; extended to cover the cycle plus buffer | Auto-expires. Removed explicitly when the circle completes. |
| **Persistent** | `MemberStats(member)` (reputation, counters, suspension) | Writes and reads of member stats | Extended when remaining TTL drops below 7 days to 30 days (`PERSISTENT_BUMP_AMOUNT`). Survives upgrades. |

Rules to keep in mind when changing code:

- **Anything that must survive the whole circle goes in instance storage**, and the function touching it
  must extend instance TTL. A function that reads config without bumping can let the contract expire.
- **Contribution flags must not expire before `payout` reads them.** The write path extends the temporary
  entry to cover the cycle interval. Changing `cycle_interval_secs` limits or the buffer changes this bound.
- **Do not reorder or delete `DataKey` variants.** Legacy variants are kept so migrations can read and remove
  them. Add new variants at the end.
- **Storage version is bumped in code.** Check `STORAGE_VERSION` in `lib.rs` before writing docs or migration
  notes. Note that `STORAGE_LAYOUT.md` may lag the code; the source is the reference.

---

## 7. Events

Every state change publishes an event through `env.events().publish(...)`. Topic symbols and data tuples are
listed in [EVENTS.md](./EVENTS.md). Changing a tuple's field order or type breaks the backend indexer
(`src/server/services/event-indexer.service.ts`). Update `EVENTS.md` and the locking tests in the same PR.

Events are read from Soroban RPC `getEvents`, filtered by contract ID. The backend indexer does this;
see the "Consuming Events in Backend" section of [README.md](./README.md#events).

---

## 8. Security notes for contributors

- Every state-changing function calls `require_auth()` on the address it acts for. Keep that pattern.
- `require_not_paused` guards most admin functions. New admin functions should follow the same pattern
  unless there is a reason not to.
- `payout` has a reentrancy guard in `PayoutLock`. Any new path that writes to external contracts or
  moves funds should be checked against that guard.
- Do not add new admin-only functions without a test that proves a non-admin call fails.
- Before adding or changing a function, check its auth check in `contracts/ajo/src/lib.rs`. Verify it
  rather than copying the pattern from a neighbouring function.

---

## 9. Checklist before opening a PR

- [ ] `stellar contract build --package stellar-ajo` succeeds from `contracts/`
- [ ] `cargo test --package stellar-ajo` passes
- [ ] New or changed entry points have a CLI example in this guide
- [ ] Event shape changes are reflected in `EVENTS.md`
- [ ] Storage key changes are reflected in `STORAGE_LAYOUT.md` and `DataKey` variants are appended, not reordered
- [ ] Cost-sensitive changes have a note in `BENCHMARKS.md`
- [ ] Upgrade-affecting changes are reflected in `UPGRADE.md`
