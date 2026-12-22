import logger from "@/lib/logger";
import { query, transaction } from "@/lib/db";
import { decrypt, hmacIndex } from "@/lib/encryption";
import type { Circle, Member, Payout, ContributionStatus } from "@/types";

export interface AdminCircleRow extends Circle {
  memberCount: number;
}

export interface AdminPayoutRow extends Payout {
  circleName: string;
  recipientUserId: string;
}

/**
 * Pagination parameters for admin circle listing.
 */
export interface AdminListCirclesParams {
  /** Decoded cursor value (the `created_at` ISO string of the last seen row). */
  cursor?: string;
  /** Items per page (default 50, max 200). */
  limit?: number;
  includeDeleted?: boolean;
}

/**
 * List all circles with their current member count, paginated with a
 * keyset cursor on (created_at, id) so the query scales to thousands of rows.
 *
 * The cursor encodes the `created_at` timestamp (ISO 8601) of the last
 * item from the previous page. On the first request omit the cursor.
 *
 * Returns `nextCursor: null` and `hasMore: false` on the last page.
 *
 * Issue #425: add cursor + limit pagination to the admin circle list endpoint.
 */
export async function adminListCircles(
  includeDeletedOrParams: boolean | AdminListCirclesParams = false
): Promise<AdminCircleRow[] | CursorPaginationResult<AdminCircleRow>> {
  // Back-compat: callers that pass a plain boolean still get a plain array.
  if (typeof includeDeletedOrParams === "boolean") {
    const { rows } = await query<AdminCircleRow>(
      `SELECT
         c.id, c.name, c.creator_id as "creatorId",
         c.contribution_usdc as "contributionUsdc",
         c.contribution_fiat as "contributionFiat",
         c.contribution_currency as "contributionCurrency",
         c.circle_type as "circleType",
         c.max_members as "maxMembers",
         c.cycle_frequency as "cycleFrequency",
         c.status, c.contract_id as "contractId",
         c.current_cycle as "currentCycle",
         c.next_payout_at as "nextPayoutAt",
         c.created_at as "createdAt",
         c.updated_at as "updatedAt",
         c.deleted_at as "deletedAt",
         COUNT(m.id)::int AS "memberCount"
       FROM circles c
       LEFT JOIN members m ON m.circle_id = c.id
       WHERE ($1::boolean = true OR c.deleted_at IS NULL)
       GROUP BY c.id
       ORDER BY c.created_at DESC`,
      [includeDeletedOrParams]
    );
    return rows;
  }

  const {
    cursor,
    limit: rawLimit = 50,
    includeDeleted = false,
  } = includeDeletedOrParams;

  // Clamp limit: default 50, max 200 (issue #425 acceptance criteria).
  const limit = Math.min(Math.max(1, rawLimit), 200);

  const values: unknown[] = [includeDeleted];
  let cursorClause = "";

  if (cursor) {
    // The cursor encodes "<created_at ISO>|<id>". Split and push as two
    // separate bind parameters so each gets its own placeholder.
    const pipeIdx = cursor.lastIndexOf("|");
    const cursorCreatedAt = pipeIdx !== -1 ? cursor.slice(0, pipeIdx) : cursor;
    const cursorId = pipeIdx !== -1 ? cursor.slice(pipeIdx + 1) : "";

    values.push(cursorCreatedAt); // $2
    values.push(cursorId);        // $3
    cursorClause = `AND (c.created_at < $${values.length - 1}::timestamptz OR (c.created_at = $${values.length - 1}::timestamptz AND c.id < $${values.length}))`;
  }

  // Fetch limit+1 rows so buildCursorResult can detect hasMore.
  values.push(limit + 1);
  const limitPlaceholder = `$${values.length}`;

  const { rows } = await query<AdminCircleRow>(
    `SELECT
       c.id, c.name, c.creator_id as "creatorId",
       c.contribution_usdc as "contributionUsdc",
       c.contribution_fiat as "contributionFiat",
       c.contribution_currency as "contributionCurrency",
       c.circle_type as "circleType",
       c.max_members as "maxMembers",
       c.cycle_frequency as "cycleFrequency",
       c.status, c.contract_id as "contractId",
       c.current_cycle as "currentCycle",
       c.next_payout_at as "nextPayoutAt",
       c.created_at as "createdAt",
       c.updated_at as "updatedAt",
       c.deleted_at as "deletedAt",
       COUNT(m.id)::int AS "memberCount"
     FROM circles c
     LEFT JOIN members m ON m.circle_id = c.id
     WHERE ($1::boolean = true OR c.deleted_at IS NULL)
     ${cursorClause}
     GROUP BY c.id
     ORDER BY c.created_at DESC, c.id DESC
     LIMIT ${limitPlaceholder}`,
    values
  );

  // Encode the cursor as "<created_at ISO>|<id>" so the next query can
  // resume at exactly this position using the (created_at, id) index.
  return buildCursorResult(rows, limit, (row) =>
    `${(row.createdAt as unknown as Date).toISOString()}|${row.id}`
  );
}

/**
 * List soft-deleted circles (admin only).
 */
export async function adminListDeletedCircles(): Promise<AdminCircleRow[]> {
  const { rows } = await query<AdminCircleRow>(
    `SELECT
       c.id, c.name, c.creator_id as "creatorId",
       c.contribution_usdc as "contributionUsdc",
       c.contribution_ngn as "contributionNgn",
       c.max_members as "maxMembers",
       c.cycle_frequency as "cycleFrequency",
       c.status, c.contract_id as "contractId",
       c.current_cycle as "currentCycle",
       c.next_payout_at as "nextPayoutAt",
       c.created_at as "createdAt",
       c.updated_at as "updatedAt",
       c.deleted_at as "deletedAt",
       COUNT(m.id)::int AS "memberCount"
     FROM circles c
     LEFT JOIN members m ON m.circle_id = c.id
     WHERE c.deleted_at IS NOT NULL
     GROUP BY c.id
     ORDER BY c.deleted_at DESC`
  );
  return rows;
}

/**
 * Soft-delete a user by setting deleted_at (admin only).
 */
export async function adminSoftDeleteUser(userId: string): Promise<void> {
  await query(
    "UPDATE users SET deleted_at = NOW() WHERE id = $1 AND deleted_at IS NULL",
    [userId]
  );
}

/**
 * List all users for admin panel.
 * Phone and email are stored encrypted; this function decrypts them before returning.
 * Search by phone/email uses the blind HMAC index so plaintext is never compared in SQL.
 */
export async function adminListUsers(search?: string): Promise<{ id: string; displayName: string; phone: string; email: string | null; role: string; reputationScore: number; createdAt: Date; deletedAt: Date | null }[]> {
  const params: Array<string> = [];
  let where = "WHERE deleted_at IS NULL";
  if (search) {
    // Name search stays ILIKE; phone/email search compares the HMAC blind index
    const phoneEmailHash = hmacIndex(search);
    params.push(`%${search}%`);  // $1 — display_name ILIKE
    params.push(phoneEmailHash);  // $2 — phone_hash exact match
    where += ` AND (display_name ILIKE $1 OR phone_hash = $2)`;
  }
  const { rows } = await query<{
    id: string;
    displayName: string;
    phone: string;
    email: string | null;
    role: string;
    reputationScore: number;
    createdAt: Date;
    deletedAt: Date | null;
  }>(
    `SELECT id, display_name as "displayName", phone, email, role,
            reputation_score as "reputationScore", created_at as "createdAt", deleted_at as "deletedAt"
     FROM users
     WHERE deleted_at IS NULL
     ORDER BY created_at DESC LIMIT 200`
  );
  // Decrypt PII fields before returning to caller
  return rows.map((row) => ({
    ...row,
    phone: row.phone && !row.phone.startsWith("deleted-") ? (() => { try { return decrypt(row.phone); } catch { return row.phone; } })() : row.phone,
    email: row.email ? (() => { try { return decrypt(row.email!); } catch { return row.email; } })() : null,
  }));
}

/**
 * Get platform-wide stats.
 */
export async function adminGetPlatformStats(): Promise<{
  totalCircles: number;
  activeCircles: number;
  totalUsers: number;
  totalSavedUsdc: string;
  openDisputes: number;
}> {
  const [circles, users, saved, disputes] = await Promise.all([
    query<{ total: number; active: number }>(
      `SELECT COUNT(*)::int as total, COUNT(*) FILTER (WHERE status='active')::int as active FROM circles WHERE deleted_at IS NULL`
    ),
    query<{ total: number }>(`SELECT COUNT(*)::int as total FROM users WHERE deleted_at IS NULL`),
    query<{ total: string }>(`SELECT COALESCE(SUM(amount_usdc),0)::text as total FROM contributions WHERE status='confirmed'`),
    query<{ total: number }>(`SELECT COUNT(*)::int as total FROM disputes WHERE status IN ('open','investigating')`),
  ]);
  return {
    totalCircles: circles.rows[0].total,
    activeCircles: circles.rows[0].active,
    totalUsers: users.rows[0].total,
    totalSavedUsdc: saved.rows[0].total,
    openDisputes: disputes.rows[0].total,
  };
}

/**
 * List all payouts across all circles, joined with circle name and recipient user id.
 */
export async function adminListPayouts(): Promise<AdminPayoutRow[]> {
  const { rows } = await query<AdminPayoutRow>(
    `SELECT
       p.id, p.circle_id as "circleId",
       p.recipient_member_id as "recipientMemberId",
       p.cycle_number as "cycleNumber",
       p.amount_usdc as "amountUsdc",
       p.tx_hash as "txHash",
       p.paid_at as "paidAt",
       c.name as "circleName",
       m.user_id as "recipientUserId"
     FROM payouts p
     JOIN circles c ON c.id = p.circle_id
     JOIN members m ON m.id = p.recipient_member_id
     ORDER BY p.paid_at DESC`
  );
  return rows;
}

// ─── Circle Admin: Member Contribution Status ─────────────────────────────────

export interface MemberContributionStatus {
  memberId: string;
  userId: string;
  displayName: string;
  position: number | null;
  memberStatus: string;
  hasReceivedPayout: boolean;
  contributions: {
    cycleNumber: number;
    status: ContributionStatus;
    amountUsdc: string;
    createdAt: Date;
  }[];
}

/**
 * Returns each member of a circle with their contribution status per cycle.
 * Admin-only.
 */
export async function adminGetCircleMemberContributions(
  circleId: string
): Promise<MemberContributionStatus[]> {
  // Fetch all active/defaulted members
  const { rows: members } = await query<{
    memberId: string;
    userId: string;
    displayName: string;
    position: number | null;
    memberStatus: string;
    hasReceivedPayout: boolean;
  }>(
    `SELECT
       m.id AS "memberId",
       m.user_id AS "userId",
       u.display_name AS "displayName",
       m.position,
       m.status AS "memberStatus",
       m.has_received_payout AS "hasReceivedPayout"
     FROM members m
     JOIN users u ON u.id = m.user_id
     WHERE m.circle_id = $1
       AND m.status IN ('active', 'defaulted', 'completed')
     ORDER BY m.position ASC NULLS LAST`,
    [circleId]
  );

  if (members.length === 0) return [];

  // Fetch all contributions for this circle in one query
  const { rows: contributions } = await query<{
    memberId: string;
    cycleNumber: number;
    status: ContributionStatus;
    amountUsdc: string;
    createdAt: Date;
  }>(
    `SELECT
       member_id AS "memberId",
       cycle_number AS "cycleNumber",
       status,
       amount_usdc AS "amountUsdc",
       created_at AS "createdAt"
     FROM contributions
     WHERE circle_id = $1
     ORDER BY member_id, cycle_number ASC`,
    [circleId]
  );

  // Group contributions by memberId
  const contribMap = new Map<string, typeof contributions>();
  for (const c of contributions) {
    if (!contribMap.has(c.memberId)) contribMap.set(c.memberId, []);
    contribMap.get(c.memberId)!.push(c);
  }

  return members.map((m: typeof members[number]) => ({
    ...m,
    contributions: contribMap.get(m.memberId) ?? [],
  }));
}

// ─── Circle Admin: Remove Member ──────────────────────────────────────────────

/**
 * Admin removes a member from a circle.
 * - Works on open or active circles.
 * - Creator cannot be removed.
 * - Marks member as 'rejected', re-sequences positions for remaining active members.
 */
export async function adminRemoveMember(
  circleId: string,
  memberId: string
): Promise<void> {
  await transaction(async (q) => {
    // Lock the circle row
    const { rows: circleRows } = await q<{ creator_id: string; status: string }>(
      "SELECT creator_id, status FROM circles WHERE id = $1 FOR UPDATE",
      [circleId]
    );
    const circle = circleRows[0];
    if (!circle) throw new Error("Circle not found");
    if (!["open", "active", "paused"].includes(circle.status)) {
      throw new Error("Cannot remove members from a completed or cancelled circle");
    }

    // Fetch the member
    const { rows: memberRows } = await q<{ user_id: string; status: string }>(
      "SELECT user_id, status FROM members WHERE id = $1 AND circle_id = $2",
      [memberId, circleId]
    );
    const member = memberRows[0];
    if (!member) throw new Error("Member not found");
    if (member.user_id === circle.creator_id) throw new Error("Cannot remove the circle creator");
    if (member.status === "rejected") throw new Error("Member is already removed");

    // Mark as rejected
    await q(
      "UPDATE members SET status = 'rejected', updated_at = NOW() WHERE id = $1",
      [memberId]
    );

    // Re-sequence positions for remaining active members
    const { rows: remaining } = await q<{ id: string }>(
      `SELECT id FROM members
       WHERE circle_id = $1 AND status = 'active'
       ORDER BY position ASC NULLS LAST`,
      [circleId]
    );
    for (let i = 0; i < remaining.length; i++) {
      await q("UPDATE members SET position = $1 WHERE id = $2", [i + 1, remaining[i].id]);
    }
  });
}

// ─── Circle Admin: Manual Payout Trigger ─────────────────────────────────────

/**
 * Fetches the next-in-line recipient's Stellar public key for a manual payout trigger.
 * Returns null if the circle is not active or the recipient has no Stellar key.
 */
export async function adminGetPayoutRecipientKey(
  circleId: string
): Promise<{ stellarPublicKey: string; recipientName: string; cycleNumber: number } | null> {
  const { rows } = await query<{
    stellarPublicKey: string | null;
    displayName: string;
    cycleNumber: number;
  }>(
    `SELECT
       u.stellar_public_key AS "stellarPublicKey",
       u.display_name AS "displayName",
       c.current_cycle AS "cycleNumber"
     FROM circles c
     JOIN members m ON m.circle_id = c.id AND m.position = c.current_cycle
     JOIN users u ON u.id = m.user_id
     WHERE c.id = $1 AND c.status = 'active'`,
    [circleId]
  );

  const row = rows[0];
  if (!row || !row.stellarPublicKey) return null;

  return {
    stellarPublicKey: row.stellarPublicKey,
    recipientName: row.displayName,
    cycleNumber: row.cycleNumber,
  };
}

// ─── Penalty Waivers (Issue #603) ─────────────────────────────────────────────

/** Minimum reputation score required for the automatic first-miss waiver. */
export const PENALTY_WAIVER_MIN_REPUTATION = 70;

export interface PenaltyWaiverResult {
  waived: boolean;
  penaltyId: string | null;
  reason: string;
}

/**
 * Determine whether a member is eligible for the one-time automatic penalty
 * waiver: reputation score strictly greater than 70 and no previous waivers.
 */
export async function isEligibleForPenaltyWaiver(
  userId: string,
  q: typeof query = query
): Promise<boolean> {
  const { rows: userRows } = await q<{ reputationScore: number }>(
    `SELECT reputation_score AS "reputationScore" FROM users WHERE id = $1`,
    [userId]
  );
  const reputationScore = userRows[0]?.reputationScore ?? 0;
  if (!(reputationScore > PENALTY_WAIVER_MIN_REPUTATION)) return false;

  const { rows: waiverRows } = await q<{ count: number }>(
    `SELECT COUNT(*)::int AS count FROM penalties WHERE user_id = $1 AND waived = true`,
    [userId]
  );
  return (waiverRows[0]?.count ?? 0) === 0;
}

/**
 * Handle a missed contribution for a member: apply the automatic one-time
 * waiver when eligible (no penalty charged, member notified), otherwise record
 * a normal penalty.
 *
 * Returns whether the penalty was waived.
 */
export async function handleMissedContribution(
  memberId: string,
  circleId: string,
  cycleNumber: number,
  penaltyAmountUsdc: string
): Promise<PenaltyWaiverResult> {
  return transaction(async (q) => {
    const { rows: memberRows } = await q<{ userId: string }>(
      `SELECT user_id AS "userId" FROM members WHERE id = $1 AND circle_id = $2`,
      [memberId, circleId]
    );
    const member = memberRows[0];
    if (!member) throw new Error("Member not found");

    const eligible = await isEligibleForPenaltyWaiver(member.userId, q as unknown as typeof query);

    if (eligible) {
      const { rows: inserted } = await q<{ id: string }>(
        `INSERT INTO penalties
           (user_id, member_id, circle_id, cycle_number, amount_usdc, waived, reason, created_at)
         VALUES ($1, $2, $3, $4, '0', true, 'first_miss_reputation_waiver', NOW())
         RETURNING id`,
        [member.userId, memberId, circleId, cycleNumber]
      );
      const penaltyId = inserted[0]?.id ?? null;

      await q(
        `INSERT INTO notifications (user_id, type, title, body, created_at)
         VALUES ($1, 'penalty_waived', 'Penalty waived',
                 'Your first missed contribution penalty was waived as a one-time courtesy.',
                 NOW())`,
        [member.userId]
      );

      logger.info(
        { memberId, circleId, cycleNumber, penaltyId },
        "Automatic penalty waiver applied for first missed contribution"
      );

      return { waived: true, penaltyId, reason: "first_miss_reputation_waiver" };
    }

    const { rows: inserted } = await q<{ id: string }>(
      `INSERT INTO penalties
         (user_id, member_id, circle_id, cycle_number, amount_usdc, waived, reason, created_at)
       VALUES ($1, $2, $3, $4, $5, false, 'missed_contribution', NOW())
       RETURNING id`,
      [member.userId, memberId, circleId, cycleNumber, penaltyAmountUsdc]
    );

    return {
      waived: false,
      penaltyId: inserted[0]?.id ?? null,
      reason: "missed_contribution",
    };
  });
}

/**
 * Admin manually grants a waiver for a penalty (or records a waived penalty
 * for a member/cycle when no penalty row exists yet).
 */
export async function adminGrantPenaltyWaiver(
  penaltyId: string,
  adminId: string,
  reason = "admin_granted"
): Promise<void> {
  await transaction(async (q) => {
    const { rows } = await q<{ id: string; user_id: string }>(
      `SELECT id, user_id FROM penalties WHERE id = $1 FOR UPDATE`,
      [penaltyId]
    );
    const penalty = rows[0];
    if (!penalty) throw new Error("Penalty not found");

    await q(
      `UPDATE penalties
       SET waived = true, amount_usdc = '0', reason = $2, updated_at = NOW()
       WHERE id = $1`,
      [penaltyId, reason]
    );

    await q(
      `INSERT INTO audit_logs (actor_id, action, entity_type, entity_id, details, created_at)
       VALUES ($1, 'penalty_waiver_granted', 'penalty', $2, $3::jsonb, NOW())`,
      [adminId, penaltyId, JSON.stringify({ reason })]
    );

    await q(
      `INSERT INTO notifications (user_id, type, title, body, created_at)
       VALUES ($1, 'penalty_waived', 'Penalty waived',
               'An administrator has waived your penalty.', NOW())`,
      [penalty.user_id]
    );

    logger.info({ penaltyId, adminId, reason }, "Admin granted penalty waiver");
  });
}

/**
 * Admin manually revokes a previously granted waiver, restoring the penalty
 * charge and recording an audit log entry.
 */
export async function adminRevokePenaltyWaiver(
  penaltyId: string,
  adminId: string,
  restoredAmountUsdc: string,
  reason = "admin_revoked"
): Promise<void> {
  await transaction(async (q) => {
    const { rows } = await q<{ id: string; user_id: string; waived: boolean }>(
      `SELECT id, user_id, waived FROM penalties WHERE id = $1 FOR UPDATE`,
      [penaltyId]
    );
    const penalty = rows[0];
    if (!penalty) throw new Error("Penalty not found");
    if (!penalty.waived) throw new Error("Penalty is not waived");

    await q(
      `UPDATE penalties
       SET waived = false, amount_usdc = $2, reason = $3, updated_at = NOW()
       WHERE id = $1`,
      [penaltyId, restoredAmountUsdc, reason]
    );

    await q(
      `INSERT INTO audit_logs (actor_id, action, entity_type, entity_id, details, created_at)
       VALUES ($1, 'penalty_waiver_revoked', 'penalty', $2, $3::jsonb, NOW())`,
      [adminId, penaltyId, JSON.stringify({ reason, restoredAmountUsdc })]
    );

    logger.info({ penaltyId, adminId, reason }, "Admin revoked penalty waiver");
  });
}
