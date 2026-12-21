#!/usr/bin/env ts-node
/**
 * verify-payout-order.ts
 *
 * Standalone verification script for the payout randomisation audit trail.
 *
 * This script reproduces the deterministic payout order for a savings circle
 * using the same Fisher-Yates shuffle algorithm as `shufflePayoutOrder` in the
 * application code. It accepts the on-chain seed (ledger hash) and the ordered
 * member list, then prints the resulting payout order.
 *
 * It can optionally compare the reproduced order against on-chain payout
 * records fetched from Horizon or from the application database.
 *
 * ---------------------------------------------------------------------------
 * Usage
 * ---------------------------------------------------------------------------
 *
 *   # Reproduce the payout order from a seed and a member list
 *   npx ts-node scripts/verify-payout-order.ts \
 *     --seed <ledger-hash> \
 *     --members <member1,member2,member3,...>
 *
 *   # Read the member list from a file (one member per line, or JSON array)
 *   npx ts-node scripts/verify-payout-order.ts \
 *     --seed <ledger-hash> \
 *     --members-file ./members.txt
 *
 *   # Compare against on-chain payout records from Horizon
 *   npx ts-node scripts/verify-payout-order.ts \
 *     --seed <ledger-hash> \
 *     --members-file ./members.txt \
 *     --horizon-url https://horizon-testnet.stellar.org \
 *     --circle-id <circle-id>
 *
 *   # Compare against payout records from the database
 *   npx ts-node scripts/verify-payout-order.ts \
 *     --seed <ledger-hash> \
 *     --members-file ./members.txt \
 *     --database-url postgres://user:pass@localhost:5432/db \
 *     --circle-id <circle-id>
 *
 * Options:
 *   --seed <hash>            Required. The on-chain seed (ledger hash) used to
 *                            derive the shuffle randomness.
 *   --members <list>         Comma-separated ordered member list.
 *   --members-file <path>    Path to a file containing the ordered member list
 *                            (one per line, or a JSON array of strings).
 *   --horizon-url <url>      Horizon base URL for fetching on-chain payout
 *                            records. Requires --circle-id.
 *   --database-url <url>     PostgreSQL connection string for fetching payout
 *                            records from the application database. Requires
 *                            --circle-id.
 *   --circle-id <id>         Circle identifier used to look up payout records.
 *   --json                   Output the result as JSON instead of a table.
 *   --help                   Show this help message.
 *
 * Exit codes:
 *   0  Success (and, when comparing, the reproduced order matches).
 *   1  Verification mismatch or runtime error.
 *   2  Invalid arguments.
 * ---------------------------------------------------------------------------
 */

import * as fs from 'fs';
import * as path from 'path';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface PayoutOrderResult {
  seed: string;
  members: string[];
  order: string[];
}

export interface PayoutRecord {
  memberId: string;
  payoutIndex: number;
  payoutDate?: string;
  txHash?: string;
}

export interface ComparisonResult {
  matches: boolean;
  expected: string[];
  actual: string[];
  mismatches: Array<{
    index: number;
    expected: string;
    actual: string;
  }>;
}

interface CliArgs {
  seed?: string;
  members?: string;
  membersFile?: string;
  horizonUrl?: string;
  databaseUrl?: string;
  circleId?: string;
  json: boolean;
  help: boolean;
}

// ---------------------------------------------------------------------------
// Deterministic shuffle (mirrors shufflePayoutOrder)
// ---------------------------------------------------------------------------

/**
 * Derive a deterministic 32-bit unsigned integer from a seed string and a
 * counter value. This mirrors the seed derivation used by the application so
 * that external parties can reproduce the exact same sequence.
 *
 * The derivation uses a simple, well-defined FNV-1a hash over the seed and the
 * counter, which is stable across platforms and runtimes.
 */
export function deriveRandomValue(seed: string, counter: number): number {
  const input = `${seed}:${counter}`;
  let hash = 0x811c9dc5; // FNV-1a 32-bit offset basis

  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    // Multiply by the FNV prime (16777619) using Math.imul for 32-bit safety.
    hash = Math.imul(hash, 0x01000193);
  }

  // Convert to an unsigned 32-bit integer.
  return hash >>> 0;
}

/**
 * Deterministically shuffle an ordered list of members using the Fisher-Yates
 * algorithm, seeded by the on-chain seed (ledger hash).
 *
 * This is the exact same algorithm as `shufflePayoutOrder` in the application
 * code. It does not mutate the input array.
 */
export function shufflePayoutOrder(seed: string, members: string[]): string[] {
  const order = [...members];
  let counter = 0;

  for (let i = order.length - 1; i > 0; i--) {
    const randomValue = deriveRandomValue(seed, counter++);
    const j = randomValue % (i + 1);

    // Swap order[i] and order[j]
    const temp = order[i];
    order[i] = order[j];
    order[j] = temp;
  }

  return order;
}

/**
 * Reproduce the payout order for a circle given its seed and ordered member
 * list.
 */
export function reproducePayoutOrder(
  seed: string,
  members: string[],
): PayoutOrderResult {
  return {
    seed,
    members: [...members],
    order: shufflePayoutOrder(seed, members),
  };
}

// ---------------------------------------------------------------------------
// Comparison helpers
// ---------------------------------------------------------------------------

/**
 * Compare the reproduced payout order against on-chain payout records.
 */
export function comparePayoutOrder(
  expected: string[],
  records: PayoutRecord[],
): ComparisonResult {
  const sortedRecords = [...records].sort(
    (a, b) => a.payoutIndex - b.payoutIndex,
  );
  const actual = sortedRecords.map((r) => r.memberId);

  const mismatches: ComparisonResult['mismatches'] = [];
  const maxLength = Math.max(expected.length, actual.length);

  for (let i = 0; i < maxLength; i++) {
    const exp = expected[i];
    const act = actual[i];
    if (exp !== act) {
      mismatches.push({
        index: i,
        expected: exp ?? '<missing>',
        actual: act ?? '<missing>',
      });
    }
  }

  return {
    matches: mismatches.length === 0,
    expected,
    actual,
    mismatches,
  };
}

// ---------------------------------------------------------------------------
// Data fetchers
// ---------------------------------------------------------------------------

/**
 * Fetch payout records from a Horizon server.
 *
 * This queries the Horizon payments endpoint for the circle's payout
 * transactions and extracts the member identifiers in payout order.
 */
export async function fetchPayoutRecordsFromHorizon(
  horizonUrl: string,
  circleId: string,
): Promise<PayoutRecord[]> {
  const baseUrl = horizonUrl.replace(/\/+$/, '');
  const url = `${baseUrl}/payments?order=asc&limit=200&include_failed=false`;

  const response = await fetch(url, {
    headers: { Accept: 'application/json' },
  });

  if (!response.ok) {
    throw new Error(
      `Horizon request failed: ${response.status} ${response.statusText}`,
    );
  }

  const data = (await response.json()) as {
    _embedded?: { records?: Array<Record<string, unknown>> };
  };

  const records = data._embedded?.records ?? [];
  const payoutRecords: PayoutRecord[] = [];

  let payoutIndex = 0;
  for (const record of records) {
    // Filter to records that belong to this circle. The exact field name
    // depends on how the application tags payout transactions; we check the
    // common `circle_id` / `memo` / `transaction_hash` fields.
    const recordCircleId =
      (record.circle_id as string | undefined) ??
      (record.circleId as string | undefined);

    if (recordCircleId && recordCircleId !== circleId) {
      continue;
    }

    const memberId =
      (record.member_id as string | undefined) ??
      (record.memberId as string | undefined) ??
      (record.to as string | undefined) ??
      (record.from as string | undefined);

    if (!memberId) {
      continue;
    }

    payoutRecords.push({
      memberId,
      payoutIndex: payoutIndex++,
      payoutDate: record.created_at as string | undefined,
      txHash: record.transaction_hash as string | undefined,
    });
  }

  return payoutRecords;
}

/**
 * Fetch payout records from the application database.
 *
 * Uses a dynamic import of `pg` so the script remains usable without a
 * database driver installed when only reproducing the order locally.
 */
export async function fetchPayoutRecordsFromDatabase(
  databaseUrl: string,
  circleId: string,
): Promise<PayoutRecord[]> {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { Client } = require('pg') as {
    Client: new (config: { connectionString: string }) => {
      connect: () => Promise<void>;
      query: (
        text: string,
        values?: unknown[],
      ) => Promise<{ rows: Array<Record<string, unknown>> }>;
      end: () => Promise<void>;
    };
  };

  const client = new Client({ connectionString: databaseUrl });
  await client.connect();

  try {
    const result = await client.query(
      `SELECT member_id, payout_index, payout_date, tx_hash
         FROM circle_payouts
        WHERE circle_id = $1
        ORDER BY payout_index ASC`,
      [circleId],
    );

    return result.rows.map((row) => ({
      memberId: String(row.member_id),
      payoutIndex: Number(row.payout_index),
      payoutDate: row.payout_date ? String(row.payout_date) : undefined,
      txHash: row.tx_hash ? String(row.tx_hash) : undefined,
    }));
  } finally {
    await client.end();
  }
}

// ---------------------------------------------------------------------------
// CLI parsing
// ---------------------------------------------------------------------------

export function parseArgs(argv: string[]): CliArgs {
  const args: CliArgs = { json: false, help: false };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const next = argv[i + 1];

    switch (arg) {
      case '--seed':
        args.seed = next;
        i++;
        break;
      case '--members':
        args.members = next;
        i++;
        break;
      case '--members-file':
        args.membersFile = next;
        i++;
        break;
      case '--horizon-url':
        args.horizonUrl = next;
        i++;
        break;
      case '--database-url':
        args.databaseUrl = next;
        i++;
        break;
      case '--circle-id':
        args.circleId = next;
        i++;
        break;
      case '--json':
        args.json = true;
        break;
      case '--help':
      case '-h':
        args.help = true;
        break;
      default:
        if (arg.startsWith('--')) {
          throw new Error(`Unknown option: ${arg}`);
        }
    }
  }

  return args;
}

export function loadMembers(args: CliArgs): string[] {
  if (args.members) {
    return args.members
      .split(',')
      .map((m) => m.trim())
      .filter((m) => m.length > 0);
  }

  if (args.membersFile) {
    const filePath = path.resolve(process.cwd(), args.membersFile);
    const content = fs.readFileSync(filePath, 'utf8').trim();

    if (content.startsWith('[')) {
      const parsed = JSON.parse(content) as unknown;
      if (!Array.isArray(parsed)) {
        throw new Error('Members file JSON must be an array of strings.');
      }
      return parsed.map((m) => String(m).trim()).filter((m) => m.length > 0);
    }

    return content
      .split(/\r?\n/)
      .map((m) => m.trim())
      .filter((m) => m.length > 0);
  }

  throw new Error('Either --members or --members-file is required.');
}

function printHelp(): void {
  // eslint-disable-next-line no-console
  console.log(`
verify-payout-order.ts

Reproduce and verify the deterministic payout order for a savings circle.

Usage:
  npx ts-node scripts/verify-payout-order.ts --seed <ledger-hash> --members <m1,m2,...>
  npx ts-node scripts/verify-payout-order.ts --seed <ledger-hash> --members-file <path>

Options:
  --seed <hash>          Required. On-chain seed (ledger hash).
  --members <list>       Comma-separated ordered member list.
  --members-file <path>  File with ordered member list (one per line or JSON array).
  --horizon-url <url>    Horizon base URL for on-chain payout records.
  --database-url <url>   PostgreSQL connection string for payout records.
  --circle-id <id>       Circle identifier for payout record lookup.
  --json                 Output result as JSON.
  --help, -h             Show this help message.
`);
}

// ---------------------------------------------------------------------------
// Output formatting
// ---------------------------------------------------------------------------

function printOrderTable(result: PayoutOrderResult): void {
  // eslint-disable-next-line no-console
  console.log(`\nSeed: ${result.seed}`);
  // eslint-disable-next-line no-console
  console.log(`Members (${result.members.length}): ${result.members.join(', ')}`);
  // eslint-disable-next-line no-console
  console.log('\nReproduced payout order:');
  // eslint-disable-next-line no-console
  console.log('  #   Member');
  // eslint-disable-next-line no-console
  console.log('  --  --------------------');
  result.order.forEach((member, index) => {
    // eslint-disable-next-line no-console
    console.log(`  ${String(index + 1).padStart(2, ' ')}  ${member}`);
  });
}

function printComparison(comparison: ComparisonResult): void {
  // eslint-disable-next-line no-console
  console.log('\nComparison against on-chain payout records:');
  if (comparison.matches) {
    // eslint-disable-next-line no-console
    console.log('  ✓ MATCH — reproduced order matches on-chain payout records.');
    return;
  }

  // eslint-disable-next-line no-console
  console.log('  ✗ MISMATCH — reproduced order does NOT match on-chain records.');
  // eslint-disable-next-line no-console
  console.log('\n  #   Expected        Actual');
  // eslint-disable-next-line no-console
  console.log('  --  --------------  --------------');
  comparison.mismatches.forEach((m) => {
    // eslint-disable-next-line no-console
    console.log(
      `  ${String(m.index + 1).padStart(2, ' ')}  ${m.expected.padEnd(14, ' ')}  ${m.actual}`,
    );
  });
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

export async function main(argv: string[] = process.argv.slice(2)): Promise<number> {
  let args: CliArgs;
  try {
    args = parseArgs(argv);
  } catch (err) {
    // eslint-disable-next-line no-console
    console.error(`Error: ${(err as Error).message}`);
    return 2;
  }

  if (args.help) {
    printHelp();
    return 0;
  }

  if (!args.seed) {
    // eslint-disable-next-line no-console
    console.error('Error: --seed is required.');
    printHelp();
    return 2;
  }

  let members: string[];
  try {
    members = loadMembers(args);
  } catch (err) {
    // eslint-disable-next-line no-console
    console.error(`Error: ${(err as Error).message}`);
    return 2;
  }

  if (members.length === 0) {
    // eslint-disable-next-line no-console
    console.error('Error: member list is empty.');
    return 2;
  }

  const result = reproducePayoutOrder(args.seed, members);

  if (args.json) {
    // eslint-disable-next-line no-console
    console.log(JSON.stringify(result, null, 2));
  } else {
    printOrderTable(result);
  }

  // Optional comparison against on-chain payout records.
  if (args.horizonUrl || args.databaseUrl) {
    if (!args.circleId) {
      // eslint-disable-next-line no-console
      console.error(
        'Error: --circle-id is required when comparing against payout records.',
      );
      return 2;
    }

    let records: PayoutRecord[];
    try {
      if (args.horizonUrl) {
        records = await fetchPayoutRecordsFromHorizon(
          args.horizonUrl,
          args.circleId,
        );
      } else {
        records = await fetchPayoutRecordsFromDatabase(
          args.databaseUrl as string,
          args.circleId,
        );
      }
    } catch (err) {
      // eslint-disable-next-line no-console
      console.error(`Error fetching payout records: ${(err as Error).message}`);
      return 1;
    }

    const comparison = comparePayoutOrder(result.order, records);

    if (args.json) {
      // eslint-disable-next-line no-console
      console.log(JSON.stringify({ ...result, comparison }, null, 2));
    } else {
      printComparison(comparison);
    }

    return comparison.matches ? 0 : 1;
  }

  return 0;
}

// Run when executed directly.
if (require.main === module) {
  main()
    .then((code) => {
      process.exitCode = code;
    })
    .catch((err) => {
      // eslint-disable-next-line no-console
      console.error(err);
      process.exitCode = 1;
    });
}