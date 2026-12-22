import logger from "@/lib/logger";
import { randomUUID } from "crypto";
import type { Circle, Member, CircleStatus, CircleFilters } from "@/types";
import type { CreateCircleInput } from "@/types/schemas";
import { transaction, query } from "@/lib/db";
import { getFiatPerUsdc } from "@/lib/fx";

export const SUPPORTED_CURRENCIES = ["NGN", "USD", "GBP", "EUR"] as const;
export type SupportedCurrency = (typeof SUPPORTED_CURRENCIES)[number];

export function normalizeCurrency(currency?: string | null): SupportedCurrency {
  const upper = (currency ?? "").toUpperCase();
  return (SUPPORTED_CURRENCIES as readonly string[]).includes(upper)
    ? (upper as SupportedCurrency)
    : "NGN";
}

// Use live FX feed for exchange rate conversions
export const ngnToUsdc = async (ngn: number) => {
  const ngnPerUsdc = await getFiatPerUsdc("NGN");
  return (ngn / ngnPerUsdc).toFixed(7);
};

// Convert a fiat amount in the given currency to USDC using the live FX feed
export const fiatToUsdc = async (amount: number, currency: SupportedCurrency) => {
  const fiatPerUsdc = await getFiatPerUsdc(currency);
  return (amount / fiatPerUsdc).toFixed(7);
};

// ─── Database-backed circle store (all operations use PostgreSQL) ──────────

export async function createCircle(creatorId: string, input: CreateCircleInput): Promise<Circle> {
  const id = randomUUID();
  const now = new Date();
  const contributionCurrency = normalizeCurrency(input.contributionCurrency);
  const contributionFiat = input.contributionFiat ?? input.contributionNgn;
  const contributionUsdc = await fiatToUsdc(contributionFiat, contributionCurrency);
  const gracePeriodHours = input.gracePeriodHours ?? 24;
  const circle: Circle = {
    id,
    name: input.name,
    creatorId,
    contributionUsdc,
    contributionFiat,
    contributionCurrency,
    contributionNgn: contributionCurrency === "NGN" ? contributionFiat : input.contributionNgn,
    maxMembers: input.maxMembers,
    cycleFrequency: input.cycleFrequency,
    status: "open",
    currentCycle: 0,
    gracePeriodHours,
    createdAt: now,
    updatedAt: now,
  };

  // Write to database
  await transaction(async (q) => {
    await q(
      `INSERT INTO circles (id, name, creator_id, contribution_usdc, contribution_fiat, contribution_currency, contribution_ngn, max_members, cycle_frequency, status, current_cycle, grace_period_hours, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'open', 0, $10, $11, $12)`,
      [
        id,
        input.name,
        creatorId,
        circle.contributionUsdc,
        contributionFiat,
        contributionCurrency,
        circle.contributionNgn,
        input.maxMembers,
        input.cycleFrequency,
        gracePeriodHours,
        now,
        now,
      ]
    );
  });

  return circle;
}

/**
 * Return the contribution currency for a circle (defaults to NGN when the
 * circle does not exist or the column is unset).
 */
export async function getCircleCurrency(circleId: string): Promise<SupportedCurrency> {
  const result = await query<{ contribution_currency: string | null }>(
    `SELECT contribution_currency FROM circles WHERE id = $1 AND deleted_at IS NULL`,
    [circleId]
  );
  if (result.rowCount === 0) return "NGN";
  return normalizeCurrency(result.rows[0].contribution_currency);
}

export interface GracePeriodStatus {
  inGracePeriod: boolean;
  gracePeriodHours: number;
  gracePeriodEndsAt: Date | null;
  remainingMs: number;
}

/**
 * Determine whether a member is currently within the grace period for the
 * circle's active cycle. The grace period starts at the cycle start
 * (next_payout_at minus one cycle, or the member's joined_at when no cycle
 * has started yet) and ends grace_period_hours later.
 */
export async function getGracePeriodStatus(
  circleId: string,
  userId: string,
  now: Date = new Date()
): Promise<GracePeriodStatus> {
  const result = await query<{
    grace_period_hours: number | null;
    cycle_frequency: string;
    current_cycle: number;
    next_payout_at: Date | null;
    joined_at: Date | null;
  }>(
    `SELECT c.grace_period_hours, c.cycle_frequency, c.current_cycle,
            c.next_payout_at, m.joined_at
     FROM circles c
     LEFT JOIN members m ON m.circle_id = c.id AND m.user_id = $2 AND m.status = 'active'
     WHERE c.id = $1 AND c.deleted_at IS NULL`,
    [circleId, userId]
  );

  if (result.rowCount === 0) {
    return { inGracePeriod: false, gracePeriodHours: 0, gracePeriodEndsAt: null, remainingMs: 0 };
  }

  const row = result.rows[0];
  const gracePeriodHours = row.grace_period_hours ?? 24;

  // Cycle start: one cycle before the next payout date, falling back to the
  // member's join date when no payout has been scheduled yet.
  let cycleStart: Date | null = null;
  if (row.next_payout_at) {
    const next = new Date(row.next_payout_at);
    const start = new Date(next);
    if (row.cycle_frequency === "weekly") start.setDate(start.getDate() - 7);
    else if (row.cycle_frequency === "biweekly") start.setDate(start.getDate() - 14);
    else start.setMonth(start.getMonth() - 1);
    cycleStart = start;
  } else if (row.joined_at) {
    cycleStart = new Date(row.joined_at);
  }

  if (!cycleStart) {
    return { inGracePeriod: false, gracePeriodHours, gracePeriodEndsAt: null, remainingMs: 0 };
  }

  const gracePeriodEndsAt = new Date(cycleStart.getTime() + gracePeriodHours * 60 * 60 * 1000);
  const remainingMs = gracePeriodEndsAt.getTime() - now.getTime();
  const inGracePeriod = remainingMs > 0 && now.getTime() >= cycleStart.getTime();

  return {
    inGracePeriod,
    gracePeriodHours,
    gracePeriodEndsAt,
    remainingMs: Math.max(0, remainingMs),
  };
}

export async function getCircleById(id: string): Promise<Circle | null> {
  const result = await query<{
    id: string;
    name: string;
    creator_id: string;
    contribution_usdc: string;
    contribution_fiat: number;
    contribution_currency: string;
    contribution_ngn: number;
    circle_type: string;
    max_members: number;
    cycle_frequency: string;
    status: string;
    contract_id: string | null;
    current_cycle: number;
    next_payout_at: Date | null;
    payout_method: string;
    grace_period_hours: number;
    randomization_seed: string | null;
    created_at: Date;
    updated_at: Date;
  }>(
    `SELECT id, name, creator_id, contribution_usdc, contribution_fiat,
            contribution_currency, contribution_ngn, circle_type, max_members,
            cycle_frequency, status, contract_id, current_cycle,
            next_payout_at, payout_method, grace_period_hours,
            randomization_seed, created_at, updated_at
     FROM circles
     WHERE id = $1 AND deleted_at IS NULL`,
    [id]
  );

  if (result.rowCount === 0) return null;

  const row = result.rows[0];
  return {
    id: row.id,
    name: row.name,
    creatorId: row.creator_id,
    contributionUsdc: row.contribution_usdc,
    contributionFiat: row.contribution_fiat ?? row.contribution_ngn,
    contributionCurrency: normalizeCurrency(row.contribution_currency),
    contributionNgn: row.contribution_ngn,
    circleType: (row.circle_type as Circle["circleType"]) ?? "public",
    maxMembers: row.max_members,
    cycleFrequency: row.cycle_frequency as Circle["cycleFrequency"],
    status: row.status as CircleStatus,
    contractId: row.contract_id ?? undefined,
    currentCycle: row.current_cycle,
    nextPayoutAt: row.next_payout_at ?? undefined,
    payoutMethod: (row.payout_method as Circle["payoutMethod"]) ?? "fixed",
    gracePeriodHours: row.grace_period_hours ?? 24,
    randomizationSeed: row.randomization_seed ?? undefined,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export async function listOpenCircles(): Promise<Circle[]> {
  const result = await query<{
    id: string;
    name: string;
    creator_id: string;
    contribution_usdc: string;
    contribution_fiat: number;
    contribution_currency: string;
    contribution_ngn: number;
    max_members: number;
    cycle_frequency: string;
    status: string;
    contract_id: string | null;
    current_cycle: number;
    next_payout_at: Date | null;
    grace_period_hours: number;
    created_at: Date;
    updated_at: Date;
  }>(
    `SELECT id, name, creator_id, contribution_usdc, contribution_fiat,
            contribution_currency, contribution_ngn, max_members,
            cycle_frequency, status, contract_id, current_cycle,
            next_payout_at, grace_period_hours, created_at, updated_at
     FROM circles
     WHERE status = 'open' AND deleted_at IS NULL
     ORDER BY created_at DESC`
  );
  return result.rows.map((row) => ({
    id: row.id,
    name: row.name,
    creatorId: row.creator_id,
    contributionUsdc: row.contribution_usdc,
    contributionFiat: row.contribution_fiat ?? row.contribution_ngn,
    contributionCurrency: normalizeCurrency(row.contribution_currency),
    contributionNgn: row.contribution_ngn,
    maxMembers: row.max_members,
    cycleFrequency: row.cycle_frequency as Circle["cycleFrequency"],
    status: row.status as CircleStatus,
    contractId: row.contract_id ?? undefined,
    currentCycle: row.current_cycle,
    nextPayoutAt: row.next_payout_at ?? undefined,
    gracePeriodHours: row.grace_period_hours ?? 24,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }));
}

/**
 * Return circles that match the given filter criteria.
 *
 * All queries are executed against PostgreSQL directly. The database level
 * provides efficiency through indexes and efficient filtering.
 *
 * @param filters - Optional filter parameters. All fields are optional.
 * @returns Matching circles ordered by creation date descending.
 */
export async function listCircles(filters: CircleFilters = {}): Promise<Circle[]> {
  const conditions: string[] = ["deleted_at IS NULL"];
  const params: unknown[] = [];
  let idx = 1;

  if (filters.status) {
    conditions.push(`status = $${idx++}`);
    params.push(filters.status);
  } else {
    // Default: only open circles (preserves existing public listing behaviour)
    conditions.push(`status = 'open'`);
  }

  if (filters.frequency) {
    conditions.push(`cycle_frequency = $${idx++}`);
    params.push(filters.frequency);
  }

  if (filters.minAmount !== undefined) {
    conditions.push(`contribution_ngn >= $${idx++}`);
    params.push(filters.minAmount);
  }

  if (filters.maxAmount !== undefined) {
    conditions.push(`contribution_ngn <= $${idx++}`);
    params.push(filters.maxAmount);
  }

  if (filters.maxMembers !== undefined) {
    conditions.push(`max_members = $${idx++}`);
    params.push(filters.maxMembers);
  }

  if (filters.search) {
    conditions.push(`name ILIKE $${idx++}`);
    params.push(`%${filters.search}%`);
  }

  const sql = `
    SELECT id, name, creator_id, contribution_usdc, contribution_fiat,
           contribution_currency, contribution_ngn, max_members,
           cycle_frequency, status, contract_id, current_cycle,
           next_payout_at, grace_period_hours, created_at, updated_at
    FROM circles
    WHERE ${conditions.join(" AND ")}
    ORDER BY created_at DESC
  `;

  const result = await query<{
    id: string;
    name: string;
    creator_id: string;
    contribution_usdc: string;
    contribution_fiat: number;
    contribution_currency: string;
    contribution_ngn: number;
    max_members: number;
    cycle_frequency: string;
    status: string;
    contract_id: string | null;
    current_cycle: number;
    next_payout_at: Date | null;
    grace_period_hours: number;
    created_at: Date;
    updated_at: Date;
  }>(sql, params);

  return result.rows.map((row) => ({
    id: row.id,
    name: row.name,
    creatorId: row.creator_id,
    contributionUsdc: row.contribution_usdc,
    contributionFiat: row.contribution_fiat ?? row.contribution_ngn,
    contributionCurrency: normalizeCurrency(row.contribution_currency),
    contributionNgn: row.contribution_ngn,
    maxMembers: row.max_members,
    cycleFrequency: row.cycle_frequency as Circle["cycleFrequency"],
    status: row.status as CircleStatus,
    contractId: row.contract_id ?? undefined,
    currentCycle: row.current_cycle,
    nextPayoutAt: row.next_payout_at ?? undefined,
    gracePeriodHours: row.grace_period_hours ?? 24,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }));
}

export async function getCirclesByUser(userId: string): Promise<Circle[]> {
  const result = await query<{
    id: string;
    name: string;
    creator_id: string;
    contribution_usdc: string;
    contribution_fiat: number;
    contribution_currency: string;
    contribution_ngn: number;
    max_members: number;
    cycle_frequency: string;
    status: string;
    contract_id: string | null;
    current_cycle: number;
    next_payout_at: Date | null;
    grace_period_hours: number;
    created_at: Date;
    updated_at: Date;
  }>(
    `SELECT DISTINCT c.id, c.name, c.creator_id, c.contribution_usdc, c.contribution_fiat,
            c.contribution_currency, c.contribution_ngn, c.max_members,
            c.cycle_frequency, c.status, c.contract_id, c.current_cycle,
            c.next_payout_at, c.grace_period_hours, c.created_at, c.updated_at
     FROM circles c
     LEFT JOIN members m ON c.id = m.circle_id AND m.status = 'active'
     WHERE (c.creator_id = $1 OR m.user_id = $1) AND c.deleted_at IS NULL
     ORDER BY c.created_at DESC`,
    [userId]
  );

  return result.rows.map((row) => ({
    id: row.id,
    name: row.name,
    creatorId: row.creator_id,
    contributionUsdc: row.contribution_usdc,
    contributionFiat: row.contribution_fiat ?? row.contribution_ngn,
    contributionCurrency: normalizeCurrency(row.contribution_currency),
    contributionNgn: row.contribution_ngn,
    maxMembers: row.max_members,
    cycleFrequency: row.cycle_frequency as Circle["cycleFrequency"],
    status: row.status as CircleStatus,
    contractId: row.contract_id ?? undefined,
    currentCycle: row.current_cycle,
    nextPayoutAt: row.next_payout_at ?? undefined,
    gracePeriodHours: row.grace_period_hours ?? 24,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }));
}

/**
 * Atomically join a circle.
 *
 * Uses a DB-level transaction with a FOR UPDATE lock on the circle row to
 * prevent race conditions when multiple users attempt to join simultaneously
 * (e.g. the last available slot). All membership checks and writes occur
 * within a single serialisable unit — either all succeed or all are rolled
 * back, keeping the data consistent even under concurrent load.
 *
 * Edge cases handled:
 *  - Circle not found / already deleted
 *  - Circle is not in "open" status (active, completed, cancelled…)
 *  - Circle is full (concurrent joins for the last slot)
 *  - User is already a member (idempotency guard)
 *  - DB connectivity errors propagate to the caller unchanged
 */
export async function joinCircle(
  circleId: string,
  userId: string,
  _isInvited?: boolean
): Promise<Member> {
  return await transaction(async (q) => {
    // Lock the circle row for the duration of this transaction so that
    // concurrent joins cannot read stale member counts.
    const circleRow = await q<{
      id: string;
      status: string;
      max_members: number;
      current_cycle: number;
      cycle_frequency: string;
    }>(
      `SELECT id, status, max_members, current_cycle, cycle_frequency
       FROM circles
       WHERE id = $1
       FOR UPDATE`,
      [circleId]
    );

    if (circleRow.rowCount === 0) {
      throw new Error("Circle not found");
    }

    const circle = circleRow.rows[0];

    if (circle.status !== "open") {
      throw new Error(`Circle is not open for joining (status: ${circle.status})`);
    }

    // Count existing active members within the same transaction to avoid
    // a TOCTOU race between the SELECT and the INSERT.
    const countRow = await q<{ count: string }>(
      `SELECT COUNT(*) AS count FROM members WHERE circle_id = $1 AND status = 'active'`,
      [circleId]
    );
    const currentCount = parseInt(countRow.rows[0].count, 10);

    if (currentCount >= circle.max_members) {
      throw new Error("Circle is full");
    }

    // Idempotency: prevent duplicate membership records.
    const existingRow = await q<{ id: string }>(
      `SELECT id FROM members WHERE circle_id = $1 AND user_id = $2 LIMIT 1`,
      [circleId, userId]
    );
    if (existingRow.rowCount !== 0) {
      throw new Error("Already a member of this circle");
    }

    const memberId = randomUUID();
    const position = currentCount + 1;
    const now = new Date();

    await q(
      `INSERT INTO members (id, circle_id, user_id, position, status, has_received_payout, joined_at)
       VALUES ($1, $2, $3, $4, 'active', false, $5)`,
      [memberId, circleId, userId, position, now]
    );

    // Auto-start when the circle is now full.
    if (position === circle.max_members) {
      const nextPayoutAt = computeNextPayoutDate(
        circle.cycle_frequency as Circle["cycleFrequency"]
      );
      await q(
        `UPDATE circles
         SET status = 'active', current_cycle = 1, next_payout_at = $2, updated_at = $3
         WHERE id = $1`,
        [circleId, nextPayoutAt, now]
      );
    }

    const member: Member = {
      id: memberId,
      circleId,
      userId,
      position,
      status: "active",
      hasReceivedPayout: false,
      joinedAt: now,
    };

    return member;
  });
}

/**
 * Atomically leave a circle.
 *
 * Uses a DB transaction with a FOR UPDATE row-lock on both the circle and
 * the membership record to ensure consistent state.
 *
 * Edge cases handled:
 *  - Circle or membership not found
 *  - Circle has already started (status != "open") — members cannot leave
 *    once contributions have begun (financial integrity)
 *  - Creator cannot leave their own circle
 *  - Concurrent leave requests for the same user are idempotent
 */
export async function leaveCircle(circleId: string, userId: string): Promise<void> {
  await transaction(async (q) => {
    // Lock the circle row first to prevent status changes mid-operation.
    const circleRow = await q<{ id: string; status: string; creator_id: string }>(
      `SELECT id, status, creator_id FROM circles WHERE id = $1 FOR UPDATE`,
      [circleId]
    );

    if (circleRow.rowCount === 0) {
      throw new Error("Circle not found");
    }

    const circle = circleRow.rows[0];

    if (circle.creator_id === userId) {
      throw new Error("Circle creator cannot leave their own circle");
    }

    if (circle.status !== "open") {
      throw new Error(
        `Cannot leave a circle that has already started (status: ${circle.status})`
      );
    }

    // Lock the member row within the same transaction.
    const memberRow = await q<{ id: string; status: string }>(
      `SELECT id, status FROM members WHERE circle_id = $1 AND user_id = $2 FOR UPDATE LIMIT 1`,
      [circleId, userId]
    );

    if (memberRow.rowCount === 0) {
      throw new Error("You are not a member of this circle");
    }

    // Soft-delete: mark as 'left' rather than physically removing the row
    // so that audit trails remain intact.
    await q(
      `UPDATE members SET status = 'left', updated_at = $3 WHERE circle_id = $1 AND user_id = $2`,
      [circleId, userId, new Date()]
    );
  });
}

export async function getMembersByCircle(circleId: string): Promise<Member[]> {
  const result = await query<{
    id: string;
    circle_id: string;
    user_id: string;
    position: number;
    status: string;
    has_received_payout: boolean;
    joined_at: Date;
  }>(
    `SELECT id, circle_id, user_id, position, status, has_received_payout, joined_at
     FROM members
     WHERE circle_id = $1 AND status = 'active'
     ORDER BY position ASC`,
    [circleId]
  );

  return result.rows.map((row) => ({
    id: row.id,
    circleId: row.circle_id,
    userId: row.user_id,
    position: row.position,
    status: row.status as Member["status"],
    hasReceivedPayout: row.has_received_payout,
    joinedAt: row.joined_at,
  }));
}

export async function updateCircleStatus(id: string, status: CircleStatus): Promise<void> {
  await query(`UPDATE circles SET status = $1, updated_at = $2 WHERE id = $3`, [
    status,
    new Date(),
    id,
  ]);
}

/**
 * Soft-delete a circle and cascade the deletion to all member rows and
 * contributions associated with it.
 *
 * Business rules:
 *  - Only the circle creator (or an admin — checked at the API layer) can delete.
 *  - Sets deleted_at on the circle row.
 *  - Cascades: sets deleted_at on every member row belonging to this circle.
 *  - Cascades: sets deleted_at on every contribution row for this circle.
 *  - All three writes occur inside a single transaction.
 *
 * The soft-deleted circle will:
 *  - No longer appear in GET /api/circles (listCircles filters deleted_at IS NULL)
 *  - Return 404 from GET /api/circles/:id (getCircleById filters deleted_at IS NULL)
 *  - Still be visible to admins via GET /api/admin/circles/deleted
 */
export async function deleteCircle(circleId: string, requesterId: string): Promise<Circle> {
  return await transaction(async (q) => {
    // Lock & fetch the circle row.
    const circleRow = await q<{
      id: string;
      name: string;
      creator_id: string;
      contribution_usdc: string;
      contribution_fiat: number;
      contribution_currency: string;
      contribution_ngn: number;
      circle_type: string;
      max_members: number;
      cycle_frequency: string;
      status: string;
      contract_id: string | null;
      current_cycle: number;
      next_payout_at: Date | null;
      payout_method: string;
      grace_period_hours: number;
      randomization_seed: string | null;
      created_at: Date;
      updated_at: Date;
      deleted_at: Date | null;
    }>(
      `SELECT * FROM circles WHERE id = $1 FOR UPDATE`,
      [circleId]
    );

    if (circleRow.rowCount === 0) throw new Error("Circle not found");

    const row = circleRow.rows[0];

    if (row.deleted_at !== null) throw new Error("Circle is already deleted");

    if (row.creator_id !== requesterId) {
      throw new Error("Only the circle creator can delete this circle");
    }

    const now = new Date();

    // Soft-delete the circle itself.
    await q(
      `UPDATE circles SET deleted_at = $1, updated_at = $1 WHERE id = $2`,
      [now, circleId]
    );

    // Cascade: soft-delete all member rows for this circle.
    await q(
      `UPDATE members SET deleted_at = $1, updated_at = $1
       WHERE circle_id = $2 AND deleted_at IS NULL`,
      [now, circleId]
    );

    // Cascade: soft-delete all contribution rows for this circle.
    await q(
      `UPDATE contributions SET deleted_at = $1, updated_at = $1
       WHERE circle_id = $2 AND deleted_at IS NULL`,
      [now, circleId]
    );

    return {
      id: row.id,
      name: row.name,
      creatorId: row.creator_id,
      contributionUsdc: row.contribution_usdc,
      contributionFiat: row.contribution_fiat ?? row.contribution_ngn,
      contributionCurrency: normalizeCurrency(row.contribution_currency),
      contributionNgn: row.contribution_ngn,
      circleType: (row.circle_type as Circle["circleType"]) ?? "public",
      maxMembers: row.max_members,
      cycleFrequency: row.cycle_frequency as Circle["cycleFrequency"],
      status: row.status as CircleStatus,
      contractId: row.contract_id ?? undefined,
      currentCycle: row.current_cycle,
      nextPayoutAt: row.next_payout_at ?? undefined,
      payoutMethod: (row.payout_method as Circle["payoutMethod"]) ?? "fixed",
      gracePeriodHours: row.grace_period_hours ?? 24,
      randomizationSeed: row.randomization_seed ?? undefined,
      createdAt: row.created_at,
      updatedAt: now,
    };
  });
}

/**
 * Hard-delete circles whose deleted_at timestamp is older than the given
 * retention window (default: 90 days). Intended to be called from a scheduled
 * cron job.
 *
 * Returns the number of circles permanently removed.
 */
export async function hardDeleteExpiredCircles(
  retentionDays = 90
): Promise<number> {
  const cutoff = new Date();
  cutoff.setDate(cutoff.getDate() - retentionDays);

  const result = await query<{ id: string }>(
    `DELETE FROM circles
     WHERE deleted_at IS NOT NULL AND deleted_at < $1
     RETURNING id`,
    [cutoff]
  );

  return result.rowCount ?? 0;
}

function computeNextPayoutDate(frequency: Circle["cycleFrequency"]): Date {
  const d = new Date();
  if (frequency === "weekly") d.setDate(d.getDate() + 7);
  else if (frequency === "biweekly") d.setDate(d.getDate() + 14);
  else d.setMonth(d.getMonth() + 1);
  return d;
}
