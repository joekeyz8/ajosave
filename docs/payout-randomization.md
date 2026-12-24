# Payout Randomization (Verifiable On-Chain Entropy)

## Overview

Payout order randomization uses the most recent closed Stellar ledger hash as a verifiable entropy source. The seed is fetched from Horizon at circle start time, stored in the database, and verified on-chain to prevent admin manipulation.

## How It Works

1. **Entropy Source**: When a randomized payout circle starts, the backend fetches the latest closed ledger hash from the Stellar Horizon API.
2. **Seed Storage**: The ledger hash is stored in `circles.randomization_seed` and `payout_method` is set to `randomized`.
3. **Deterministic Shuffle**: Members are shuffled using Fisher-Yates algorithm seeded by the ledger hash. Identical seeds produce identical payout orders.
4. **On-Chain Verification**: The ledger hash is included in the contract initialize call for verification. The contract stores and validates the seed.
5. **Immutability**: The admin cannot override randomization without on-chain evidence - the seed is sourced from verifiable blockchain entropy.

## Implementation

- **Service**: `src/server/services/payout-randomization.service.ts`
- **Migration**: `migrations/1745592000000_add-payout-randomization.ts`
- **Shuffle Algorithm**: Fisher-Yates with hash-based PRNG seeded from the ledger hash

## API

### Fetching Ledger Hash
```typescript
import { fetchLatestLedgerHash } from "@/server/services/payout-randomization.service";
const { ledgerHash, ledgerSequence } = await fetchLatestLedgerHash();
```

### Storing Seed
```typescript
import { storeRandomizationSeed } from "@/server/services/payout-randomization.service";
await storeRandomizationSeed(circleId, ledgerHash, ledgerSequence);
```

### Shuffling
```typescript
import { shufflePayoutOrder } from "@/server/services/payout-randomization.service";
const shuffledMembers = shufflePayoutOrder(members, ledgerHash);
```

### Verification
```typescript
import { verifyRandomizationSeed } from "@/server/services/payout-randomization.service";
const isValid = await verifyRandomizationSeed(circleId, providedSeed);
```

## Reproducibility

The shuffle algorithm is deterministic:
- Given the same seed (ledger hash), the same set of items will always produce the same shuffled order
- Tests validate that identical seeds produce identical orders
- The seed can be verified against the stored value in the database

## Security

- **Verifiable Entropy**: Ledger hashes are produced by the Stellar network consensus, not controllable by the admin
- **On-Chain Verification**: The seed is passed to the smart contract during initialization for verification
- **No Admin Override**: Without the actual ledger hash from Horizon at start time, randomization cannot be manipulated
- **Audit Trail**: The seed and ledger sequence are logged and stored for transparency

## Independent Verification Guide

This section is written for an external party (for example, a circle member) who wants to confirm that the payout order was fairly randomised and not manipulated. You do not need access to the backend database or any private keys — only the public on-chain data.

### 1. Where the seed comes from (seed generation)

1. When a randomised payout circle starts, the backend calls the Stellar Horizon API and requests the **most recent closed ledger**.
2. The `hash` field of that ledger (a 64-character hex string) is used as the seed. The ledger `sequence` number is stored alongside it for provenance.
3. The seed and ledger sequence are persisted in `circles.randomization_seed` / `circles.randomization_ledger_sequence` and passed to the contract `initialize` call, so the contract stores the same value on-chain.
4. Because ledger hashes are produced by Stellar network consensus, the circle admin cannot choose or predict the seed.

To fetch the same ledger independently:

```bash
# Replace <SEQUENCE> with the ledger sequence recorded for the circle
curl -s "https://horizon.stellar.org/ledgers/<SEQUENCE>" | jq -r '.hash'
```

The returned hash must match the seed stored on-chain for the circle. If it does not, the on-chain seed was not taken from that ledger and the circle should be treated as unverified.

### 2. The derivation algorithm (exact specification)

The shuffle is fully deterministic. Given the seed string and the ordered list of member addresses, the payout order is derived as follows:

1. **Seed hash (32-bit accumulation)**
   - Start with `state = 0`.
   - For each character of the seed string, in order:
     - `state = (state * 31 + charCode) & 0x7fffffff`
   - `charCode` is the UTF-16 code unit of the character (`seed.charCodeAt(i)`). For a hex ledger hash this is simply the ASCII code of each hex digit.
2. **PRNG step (linear congruential generator)**
   - Each time a random number is needed:
     - `state = (state * 1103515245 + 12345) & 0x7fffffff`
     - The random value is `state`.
   - The mask `0x7fffffff` keeps the state a non-negative 31-bit integer, so results are identical across JavaScript/TypeScript runtimes.
3. **Fisher-Yates shuffle (from the end)**
   - Copy the member list into a new array `order` (do not mutate the input).
   - For `i` from `order.length - 1` down to `1`:
     - Draw the next PRNG value `r`.
     - `j = r % (i + 1)`
     - Swap `order[i]` and `order[j]`.
   - The resulting array is the payout rotation order: `order[0]` receives the payout in round 1, `order[1]` in round 2, and so on.

Notes:
- The member list must be in the **same order** the backend used when shuffling (the order members were returned from the database at circle start, typically ascending by join/creation order). Any reordering of the input list changes the output.
- The algorithm uses only integer arithmetic, so it can be reproduced in any language.

### 3. Step-by-step reproduction of the rotation order

1. Look up the circle on-chain (or in the public API) and record:
   - the stored seed (`randomization_seed`),
   - the ledger sequence (`randomization_ledger_sequence`),
   - the member list in join order.
2. Confirm the seed against Horizon using the `curl` command in section 1.
3. Run the verification script (section 4) with the seed and member list.
4. The script prints the derived rotation order, one address per round.

### 4. Verification script

The reference TypeScript implementation lives at [`scripts/verify-payout-order.ts`](../scripts/verify-payout-order.ts). It takes the on-chain seed and the member list and prints the payout order:

```bash
# Using ts-node / tsx
npx tsx scripts/verify-payout-order.ts \
  --seed <ON_CHAIN_SEED> \
  --members <ADDR_1>,<ADDR_2>,<ADDR_3>
```

Example output:

```
Seed:    <ON_CHAIN_SEED>
Ledger:  <LEDGER_SEQUENCE>
Round 1: <ADDR_2>
Round 2: <ADDR_3>
Round 3: <ADDR_1>
```

The script is a standalone re-implementation of the derivation in section 2; it does not import backend code, so it can be run by anyone with Node.js.

### 5. Comparing against on-chain payout records

After running the script, compare the printed order with the actual payouts recorded on-chain:

1. Query the contract's payout events (or the `payouts` table exposed by the public API) for the circle.
2. Sort the recorded payouts by round number.
3. For each round `n`, the recipient address in the on-chain record must equal `order[n - 1]` from the script output.
4. Every member must appear exactly once, and the set of recipients must equal the member list.

If all rounds match, the payout order was produced by the committed seed and was not manipulated. If any round differs, the on-chain payout order does not match the verifiable seed and should be reported.

### 6. UI entry point

The circle detail page includes a **"How is payout order decided?"** link that points to this guide, so members can reach the verification instructions directly from their circle.

## Mobile Store Listing Requirements

App store listings (Apple App Store and Google Play) require publicly reachable legal links. Before submitting a mobile build, ensure the following URLs are live and linked from the store listing metadata:

- **Privacy Policy**: `/legal/privacy`
- **Terms of Service**: `/legal/terms`
- **Support / Contact**: `/legal/support`

These pages must be accessible without authentication and must match the links shown inside the mobile app's settings screen.
