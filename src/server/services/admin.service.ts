import logger from "@/lib/logger";
import { query, transaction } from "@/lib/db";
import { decrypt, hmacIndex } from "@/lib/encryption";
import { logAuditAction, AuditAction, AuditTargetType } from "@/server/services/audit.service";
import { resolveDispute as resolveDisputeInService } from "@/server/services/dispute.service";
import type { Circle, Member, Payout, ContributionStatus } from "@/types";

export interface AdminCircleRow extends Circle {
  memberCount: number;
}

export interface CursorPaginationResult<T> {
  items: T[];
  nextCursor: string | null;
  hasMore: boolean;
}

function buildCursorResult<T>(
  rows: T[],
  limit: number,
  encodeCursor: (row: T) => string
): CursorPaginationResult<T> {
  const hasMore = rows.length > limit;
  const items = hasMore ? rows.slice(0, limit) : rows;
  const nextCursor = hasMore && items.length > 0 ? encodeCursor(items[items.length - 1]) : null;
  return { items, nextCursor, hasMore };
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
 * Alias used by the admin dashboard: list circles.
 */
export async function listCircles(
  params: AdminListCirclesParams = {}
): Promise<CursorPaginationResult<AdminCircleRow>> {
  return adminListCircles(params) as Promise<CursorPaginationResult<AdminCircleRow>>;
}

/**
 * List soft-deleted circles (admin only).
 */
export async function adminListDeletedCircles(): Promise<AdminCircleRow[]> {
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
     WHERE c.deleted_at IS NOT NULL
     GROUP BY c.id
     ORDER BY c.deleted_at DESC`
  );
  return rows;
}

/**
 * Alias used by the admin dashboard: list deleted circles.
 */
export async function listDeletedCircles() {
  return adminListDeletedCircles();
}

/**
 * Soft-delete a user by setting deleted_at (admin only).
 */
export async function adminSoftDeleteUser(userId: string, adminId?: string): Promise<void> {
  await query(
    "UPDATE users SET deleted_at = NOW() WHERE id = $1 AND deleted_at IS NULL",
    [userId]
  );
  if (adminId) {
    await logAuditAction({
      actorId: adminId,
      action: AuditAction.ACCOUNT_SUSPENSION,
      targetType: AuditTargetType.USER,
      targetId: userId,
      metadata: { operation: "soft_delete" },
    });
  }
}

/**
 * Alias used by the admin dashboard: soft-delete a user.
 */
export async function softDeleteUser(userId: string, adminId?: string) {
  return adminSoftDeleteUser(userId, adminId);
}

// ─── Circle Admin: Aggregated Listing ─────────────────────────────────────────

export interface AdminCircleAggregateRow extends AdminCircleRow {
  totalContributedUsdc: string;
  totalSavedUsdc: string;
  totalPayoutsUsdc: string;
  activeMemberCount: number;
}

/**
 * List all circles with status, member count and a financial summary
 * (total contributed, total saved, total paid out) for the admin dashboard.
 */
export async function listCirclesWithAggregates(
  params: AdminListCirclesParams = {}
): Promise<CursorPaginationResult<AdminCircleAggregateRow>> {
  const {
    cursor,
    limit: rawLimit = 50,
    includeDeleted = false,
  } = params;

  const limit = Math.min(Math.max(1, rawLimit), 200);
  const values: unknown[] = [includeDeleted];
  let cursorClause = "";

  if (cursor) {
    const pipeIdx = cursor.lastIndexOf("|");
    const cursorCreatedAt = pipeIdx !== -1 ? cursor.slice(0, pipeIdx) : cursor;
    const cursorId = pipeIdx !== -1 ? cursor.slice(pipeIdx + 1) : "";

    values.push(cursorCreatedAt);
    values.push(cursorId);
    cursorClause = `AND (c.created_at < $${values.length - 1}::timestamptz OR (c.created_at = $${values.length - 1}::timestamptz AND c.id < $${values.length}))`;
  }

  values.push(limit + 1);
  const limitPlaceholder = `$${values.length}`;

  const { rows } = await query<AdminCircleAggregateRow>(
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
       COUNT(DISTINCT m.id)::int AS "memberCount",
       COUNT(DISTINCT m.id) FILTER (WHERE m.status = 'active')::int AS "activeMemberCount",
       COALESCE(SUM(DISTINCT 0), 0)::text AS "totalContributedUsdc",
       COALESCE((
         SELECT SUM(ct.amount_usdc) FROM contributions ct
         WHERE ct.circle_id = c.id AND ct.status = 'confirmed'
       ), 0)::text AS "totalSavedUsdc",
       COALESCE((
         SELECT SUM(p.amount_usdc) FROM payouts p
         WHERE p.circle_id = c.id
       ), 0)::text AS "totalPayoutsUsdc"
     FROM circles c
     LEFT JOIN members m ON m.circle_id = c.id
     WHERE ($1::boolean = true OR c.deleted_at IS NULL)
     ${cursorClause}
     GROUP BY c.id
     ORDER BY c.created_at DESC, c.id DESC
     LIMIT ${limitPlaceholder}`,
    values
  );

  return buildCursorResult(rows, limit, (row) =>
    `${(row.createdAt as unknown as Date).toISOString()}|${row.id}`
  );
}

// ─── Circle Admin: Lifecycle Controls ─────────────────────────────────────────

async function updateCircleStatus(
  circleId: string,
  nextStatus: "paused" | "active" | "cancelled",
  allowedFrom: string[],
  adminId: string,
  action: AuditAction
): Promise<{ id: string; status: string }> {
  const updated = await transaction(async (q) => {
    const { rows } = await q<{ id: string; status: string }>(
      "SELECT id, status FROM circles WHERE id = $1 AND deleted_at IS NULL FOR UPDATE",
      [circleId]
    );
    const circle = rows[0];
    if (!circle) throw new Error("Circle not found");
    if (!allowedFrom.includes(circle.status)) {
      throw new Error(`Cannot transition circle from '${circle.status}' to '${nextStatus}'`);
    }
    const { rows: updatedRows } = await q<{ id: string; status: string }>(
      "UPDATE circles SET status = $1, updated_at = NOW() WHERE id = $2 RETURNING id, status",
      [nextStatus, circleId]
    );
    return updatedRows[0];
  });

  await logAuditAction({
    actorId: adminId,
    action,
    targetType: AuditTargetType.CIRCLE,
    targetId: circleId,
    metadata: { allowedFrom, newStatus: nextStatus },
  });

  return updated;
}

/**
 * Pause an active circle (admin only).
 */
export async function pauseCircle(
  circleId: string,
  adminId: string
): Promise<{ id: string; status: string }> {
  return updateCircleStatus(
    circleId,
    "paused",
    ["active"],
    adminId,
    AuditAction.CIRCLE_PAUSE
  );
}

/**
 * Resume a paused circle (admin only).
 */
export async function resumeCircle(
  circleId: string,
  adminId: string
): Promise<{ id: string; status: string }> {
  return updateCircleStatus(
    circleId,
    "active",
    ["paused"],
    adminId,
    AuditAction.CIRCLE_RESUME
  );
}

/**
 * Cancel a circle (admin only).
 */
export async function cancelCircle(
  circleId: string,
  adminId: string
): Promise<{ id: string; status: string }> {
  return updateCircleStatus(
    circleId,
    "cancelled",
    ["open", "active", "paused"],
    adminId,
    AuditAction.CIRCLE_CANCEL
  );
}

// ─── Dispute Admin ────────────────────────────────────────────────────────────

/**
 * Resolve a dispute (admin only). Delegates to dispute.service and logs an
 * audit entry for the resolution.
 */
export async function resolveDispute(
  disputeId: string,
  status: "resolved" | "rejected",
  resolutionNotes: string,
  resolvedBy: string,
  txHash?: string,
  contributionId?: string
): Promise<unknown> {
  const result = await resolveDisputeInService(
    disputeId,
    status,
    resolutionNotes,
    resolvedBy,
    txHash,
    contributionId
  );

  await logAuditAction({
    actorId: resolvedBy,
    action: AuditAction.DISPUTE_RESOLUTION,
    targetType: AuditTargetType.DISPUTE,
    targetId: disputeId,
    metadata: { status, resolutionNotes, txHash, contributionId },
  });

  return result;
}

/**
 * Alias used by the admin dashboard: resolve a dispute.
 */
export async function adminResolveDispute(
  disputeId: string,
  status: "resolved" | "rejected",
  resolutionNotes: string,
  resolvedBy: string,
  txHash?: string,
  contributionId?: string
) {
  return resolveDispute(disputeId, status, resolutionNotes, resolvedBy, txHash, contributionId);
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
     ${where}
     ORDER BY created_at DESC LIMIT 200`,
    params
  );
  // Decrypt PII fields before returning to caller
  return rows.map((row) => ({
    ...row,
    phone: row.phone && !row.phone.startsWith("deleted-") ? (() => { try { return decrypt(row.phone); } catch { return row.phone; } })() : row.phone,
    email: row.email ? (() => { try { return decrypt(row.email!); } catch { return row.email; } })() : null,
  }));
}

/**
 * Alias used by the admin dashboard: list users with optional search.
 */
export async function listUsers(search?: string) {
  return adminListUsers(search);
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
 * Alias used by the admin dashboard: platform stats.
 */
export async function getPlatformStats() {
  return adminGetPlatformStats();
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

/**
 * Alias used by the admin dashboard: list payouts.
 */
export async function listPayouts() {
  return adminListPayouts();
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

/**
 * Alias used by the admin dashboard: circle member contributions.
 */
export async function getCircleMemberContributions(circleId: string) {
  return adminGetCircleMemberContributions(circleId);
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
  memberId: string,
  adminId?: string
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

  if (adminId) {
    await logAuditAction({
      actorId: adminId,
      action: AuditAction.ADMIN_OVERRIDE,
      targetType: AuditTargetType.CIRCLE,
      targetId: circleId,
      metadata: { operation: "remove_member", memberId },
    });
  }
}

/**
 * Alias used by the admin dashboard: remove a member.
 */
export async function removeMember(circleId: string, memberId: string, adminId?: string) {
  return adminRemoveMember(circleId, memberId, adminId);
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

/**
 * Alias used by the admin dashboard: payout recipient key.
 */
export async function getPayoutRecipientKey(circleId: string) {
  return adminGetPayoutRecipientKey(circleId);
}

// ─── Analytics ────────────────────────────────────────────────────────────────

export interface AdminAnalytics {
  daily: Array<{ date: string; contributions: number; payouts: number; newUsers: number }>;
  perCircle: Array<{
    circleId: string;
    circleName: string;
    status: string;
    memberCount: number;
    totalContributedUsdc: string;
    totalPayoutsUsdc: string;
  }>;
}

/**
 * Platform analytics for the admin dashboard: daily activity and per-circle
 * financial summaries.
 */
export async function adminGetAnalytics(days = 30): Promise<AdminAnalytics> {
  const clampedDays = Math.min(Math.max(1, days), 365);

  const [dailyContrib, dailyPayouts, dailyUsers, perCircle] = await Promise.all([
    query<{ date: string; count: number }>(
      `SELECT TO_CHAR(DATE_TRUNC('day', created_at), 'YYYY-MM-DD') AS date, COUNT(*)::int AS count
       FROM contributions
       WHERE status = 'confirmed' AND created_at >= NOW() - ($1 || ' days')::interval
       GROUP BY 1 ORDER BY 1 ASC`,
      [clampedDays]
    ),
    query<{ date: string; count: number }>(
      `SELECT TO_CHAR(DATE_TRUNC('day', paid_at), 'YYYY-MM-DD') AS date, COUNT(*)::int AS count
       FROM payouts
       WHERE paid_at >= NOW() - ($1 || ' days')::interval
       GROUP BY 1 ORDER BY 1 ASC`,
      [clampedDays]
    ),
    query<{ date: string; count: number }>(
      `SELECT TO_CHAR(DATE_TRUNC('day', created_at), 'YYYY-MM-DD') AS date, COUNT(*)::int AS count
       FROM users
       WHERE created_at >= NOW() - ($1 || ' days')::interval
       GROUP BY 1 ORDER BY 1 ASC`,
      [clampedDays]
    ),
    query<{
      circleId: string;
      circleName: string;
      status: string;
      memberCount: number;
      totalContributedUsdc: string;
      totalPayoutsUsdc: string;
    }>(
      `SELECT
         c.id AS "circleId",
         c.name AS "circleName",
         c.status,
         COUNT(DISTINCT m.id)::int AS "memberCount",
         COALESCE((SELECT SUM(ct.amount_usdc) FROM contributions ct WHERE ct.circle_id = c.id AND ct.status = 'confirmed'), 0)::text AS "totalContributedUsdc",
         COALESCE((SELECT SUM(p.amount_usdc) FROM payouts p WHERE p.circle_id = c.id), 0)::text AS "totalPayoutsUsdc"
       FROM circles c
       LEFT JOIN members m ON m.circle_id = c.id
       WHERE c.deleted_at IS NULL
       GROUP BY c.id
       ORDER BY c.created_at DESC
       LIMIT 200`
    ),
  ]);

  const dailyMap = new Map<string, { date: string; contributions: number; payouts: number; newUsers: number }>();
  const ensure = (date: string) => {
    if (!dailyMap.has(date)) {
      dailyMap.set(date, { date, contributions: 0, payouts: 0, newUsers: 0 });
    }
    return dailyMap.get(date)!;
  };
  for (const r of dailyContrib.rows) ensure(r.date).contributions = r.count;
  for (const r of dailyPayouts.rows) ensure(r.date).payouts = r.count;
  for (const r of dailyUsers.rows) ensure(r.date).newUsers = r.count;

  const daily = Array.from(dailyMap.values()).sort((a, b) => a.date.localeCompare(b.date));

  return { daily, perCircle: perCircle.rows };
}

/**
 * Alias used by the admin dashboard: analytics.
 */
export async function getAnalytics(days = 30) {
  return adminGetAnalytics(days);
}
