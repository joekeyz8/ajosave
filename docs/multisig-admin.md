# Multisig Admin Operations

The Ajo contract uses an on-chain M-of-N multisig for all admin operations on mainnet, eliminating the single-admin key as a point of failure.

## How It Works

Admin operations (`payout`, `set_payout_order`, `upgrade`) require **M approvals from N configured signers** before they execute.

### Flow

```
Signer A  ──► approve_operation(op_hash)  ──► contract stores approval
Signer B  ──► approve_operation(op_hash)  ──► approval count = M ✓
Any Signer ──► payout(caller, op_hash)    ──► executes, clears approvals
```

### op_hash

Each operation is identified by a 32-byte hash computed **off-chain**:

| Operation | Hash input |
|-----------|-----------|
| `payout` | `SHA-256("payout:<cycle_number>")` |
| `set_payout_order` | `SHA-256("set_payout_order:<order_csv>")` |
| `upgrade` | `SHA-256("upgrade:<new_wasm_hash_hex>")` |

All signers must use the **same hash** for the same operation. Approvals expire after **1 hour** to prevent stale approvals being replayed.

## Mainnet Operational Guide

This section is the step-by-step runbook for standing up and operating the multisig admin on mainnet. Follow it in order; do not skip verification steps.

### 1. Key generation ceremony

The ceremony must be performed **offline** on air-gapped machines. No signer key may ever touch a networked host.

**Prerequisites**

- One air-gapped laptop per signer (fresh OS install, no network interfaces enabled, no shared storage).
- One hardware wallet or HSM per signer.
- Two independent operators present as witnesses (one records, one verifies).
- A printed copy of this runbook and a paper log sheet.

**Procedure**

1. Boot each air-gapped machine from verified media and confirm it has no network connectivity.
2. On each machine, generate exactly one keypair for that signer:
   ```bash
   stellar keys generate signer-1 --network mainnet
   stellar keys address signer-1
   ```
3. Write the **public key** (`G...`) on the paper log sheet next to the signer slot and the hardware wallet serial number.
4. Export the secret seed directly to the hardware wallet/HSM. Do **not** print, screenshot, or copy the seed to any file on disk.
5. Verify the hardware wallet address matches the public key printed in step 3.
6. Repeat steps 2–5 for each signer on a **separate** air-gapped machine.
7. Both witnesses sign the paper log sheet. Store the sheet in the security safe.

**Recording public keys**

| Slot | Public key (`G...`) | Hardware wallet serial | Custodian | Witness 1 | Witness 2 |
|------|---------------------|------------------------|-----------|-----------|-----------|
| 1 | | | | | |
| 2 | | | | | |
| 3 | | | | | |

**Verify the signer list before proceeding**

- Confirm every public key is a valid Stellar `G...` address (`stellar keys address` output, not hand-typed).
- Confirm the number of recorded keys equals N and the intended threshold is M.
- Confirm no two slots share a hardware wallet serial number.
- Confirm the secret seeds exist only on the hardware wallets/HSMs.

### 2. Shard distribution and custody

Each signer key is a **shard** of the multisig authority. Distribution rules:

- **One shard per custodian.** No single person, machine, or location holds more than one shard.
- **Separate hardware wallets or HSMs.** Never store two signer seeds on the same device.
- **Geographic separation.** Custodians should be in at least two distinct physical locations.
- **Custody assignment.** Record the custodian, backup location, and recovery contact for each shard in the custody register (kept in the security safe, not in the repo).
- **No single machine holding all keys.** The build/CI environment, deployer laptop, and any shared jump host must hold zero signer seeds.
- **Backups.** If a shard is backed up, the backup must be encrypted, stored offline, and held by a different person than the primary custodian.

### 3. Stellar multi-sig account setup (mainnet)

#### 3.1 Choose signers and threshold

Recommended for mainnet: **2-of-3** (tolerates one lost key, requires collusion of 2 to act).

```bash
# Example: 3 signers, threshold = 2
SIGNER_1=GABC...
SIGNER_2=GDEF...
SIGNER_3=GHIJ...
THRESHOLD=2
```

#### 3.2 Initialize the contract

```bash
stellar contract invoke \
  --id $CONTRACT_ID \
  --network mainnet \
  --source $SIGNER_1 \
  -- initialize \
  --signers "[\"$SIGNER_1\",\"$SIGNER_2\",\"$SIGNER_3\"]" \
  --threshold 2 \
  --token $USDC_CONTRACT \
  --contribution_amount 10000000 \
  --max_members 10 \
  --cycle_interval_secs 2592000
```

All N signers must sign the `initialize` transaction.

#### 3.3 Verify the on-chain configuration

Before any admin operation, confirm the contract holds the expected signer set and threshold:

```bash
# Confirm the configured signers and threshold
stellar contract invoke --id $CONTRACT_ID --network mainnet \
  -- get_signers

stellar contract invoke --id $CONTRACT_ID --network mainnet \
  -- get_threshold
```

Checklist:

- [ ] Returned signer list matches the ceremony log sheet exactly (same order, same keys).
- [ ] Returned threshold equals the intended M.
- [ ] No unexpected signer is present.
- [ ] The contract admin/owner is the multisig account, not a single key.

### 4. Approve and execute a payout

```bash
# Compute op_hash off-chain (Node.js example)
node -e "
const crypto = require('crypto');
const cycle = 1;
const hash = crypto.createHash('sha256').update('payout:' + cycle).digest('hex');
console.log(hash);
"

# Signer 1 approves
stellar contract invoke --id $CONTRACT_ID --source $SIGNER_1 \
  -- approve_operation --signer $SIGNER_1 --op_hash $OP_HASH

# Signer 2 approves (now M=2 reached)
stellar contract invoke --id $CONTRACT_ID --source $SIGNER_2 \
  -- approve_operation --signer $SIGNER_2 --op_hash $OP_HASH

# Any signer executes
stellar contract invoke --id $CONTRACT_ID --source $SIGNER_1 \
  -- payout --caller $SIGNER_1 --op_hash $OP_HASH
```

## Key Rotation

Rotate a key when a custodian leaves, a device is suspected compromised, or on a scheduled cadence. Rotation is itself an M-of-N operation: the `upgrade` must be approved by M current signers before it executes.

### Procedure

1. **Generate the new keypair** on an air-gapped machine, following the ceremony in section 1. Record the new public key on the ceremony log sheet.
2. **Compute the upgrade op_hash** off-chain:
   ```bash
   node -e "
   const crypto = require('crypto');
   const wasmHash = process.argv[1];
   console.log(crypto.createHash('sha256').update('upgrade:' + wasmHash).digest('hex'));
   " $NEW_WASM_HASH
   ```
   All signers must use this exact hash.
3. **Collect M approvals** from the current signers via `approve_operation`:
   ```bash
   stellar contract invoke --id $CONTRACT_ID --network mainnet --source $SIGNER_1 \
     -- approve_operation --signer $SIGNER_1 --op_hash $OP_HASH
   # repeat for each approving signer until get_approval_count >= M
   ```
   Confirm with `get_approval_count --op_hash $OP_HASH` before proceeding.
4. **Call `upgrade`** with the new WASM hash:
   ```bash
   stellar contract invoke --id $CONTRACT_ID --network mainnet --source $SIGNER_1 \
     -- upgrade --caller $SIGNER_1 --op_hash $OP_HASH --new_wasm_hash $NEW_WASM_HASH
   ```
5. **Re-initialize with the updated signers list**, replacing the rotated key with the new public key and keeping the threshold at M:
   ```bash
   stellar contract invoke --id $CONTRACT_ID --network mainnet --source $SIGNER_1 \
     -- initialize \
     --signers "[\"$SIGNER_1\",\"$NEW_SIGNER\",\"$SIGNER_3\"]" \
     --threshold 2 \
     --token $USDC_CONTRACT \
     --contribution_amount 10000000 \
     --max_members 10 \
     --cycle_interval_secs 2592000
   ```
6. **Verify** the rotation: run `get_signers` and `get_threshold` and confirm the old key is gone, the new key is present, and the threshold is unchanged.
7. **Retire the old key**: destroy the old seed on its hardware wallet/HSM, update the custody register, and record the rotation in the security log.

> **Important:** Store signer keys in separate hardware wallets or HSMs. Never store all keys on the same machine.

## Disaster Recovery: Lost or Compromised Shard

A lost shard reduces the effective signer count. With a 2-of-3 setup, one lost shard is survivable; two lost shards means the multisig can no longer act and recovery requires the offline backup procedure below.

### Procedure

1. **Identify the lost key.** Confirm which signer slot is affected and whether the shard is lost (device destroyed/unavailable) or compromised (device or seed exposed). Treat "unknown" as compromised.
2. **Contain.** If compromised, assume the shard may be used by an attacker. Do not use the remaining signers to approve any unrelated operation until rotation completes.
3. **Rotate the remaining signers.** Follow the Key Rotation procedure above, replacing the lost/compromised key with a newly generated key. If the lost shard is compromised, rotate **all** remaining signers as well, since the attacker may have observed approval traffic.
4. **Re-establish the threshold.** After re-initialization, verify `get_signers` and `get_threshold` show the intended N and M with only healthy keys.
5. **Restore redundancy.** Generate a replacement shard on a fresh air-gapped machine and distribute it per section 2 so the signer count returns to N.
6. **Verify end-to-end.** Perform a no-op approval/verification cycle (e.g. `get_approval_count` on a test op_hash) to confirm the multisig functions.

### Post-incident checklist

- [ ] Lost/compromised shard identified and documented.
- [ ] All affected keys rotated and old seeds destroyed.
- [ ] On-chain signer list and threshold verified.
- [ ] Custody register and ceremony log updated.
- [ ] Incident report filed with the security team.
- [ ] Root cause recorded and runbook updated if needed.

## Security Team Review and Approval

This guide must be reviewed and approved by the security team before mainnet launch and after any material change to the multisig procedure.

| Role | Name | Date | Signature |
|------|------|------|-----------|
| Security Lead | | | |
| Contract Engineer | | | |
| Operations Lead | | | |

Approval status: **PENDING** — update to **APPROVED** once all sign-offs are recorded.

## Checking Approval Status

```bash
stellar contract invoke --id $CONTRACT_ID \
  -- get_approval_count --op_hash $OP_HASH
```

Returns the current number of valid approvals (0 if expired).

## Security Properties

- **No single point of failure** — requires M colluding signers to act
- **Replay protection** — approvals expire after 1 hour
- **Signer-only** — non-signers cannot submit approvals
- **Atomic execution** — approvals are cleared after the operation executes
