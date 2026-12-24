import logger from "@/lib/logger";
import { query, transaction } from "@/lib/db";
import { getCircleById } from "./circle.service";
import { notifyWaitlistSpotOpened } from "./notification.service";

export interface WaitlistStatus {
  isOnWaitlist: boolean;
  position: number | null;
}

export interface WaitlistEntry {
  userId: string;
  joinedAt: Date;
  priority: number;
  promotedAt: Date | null;
  acceptanceExpiresAt: Date | null;
}

export interface WaitlistSlotStatus {
  isPromoted: boolean;
  acceptanceExpiresAt: Date | null;
  isExpired: boolean;
}

/** Hours a promoted member has to accept an opened slot. */
export const WAITLIST_ACCEPTANCE_WINDOW_HOURS = 24;

/**
 * Add a user to a circle's waitlist if the circle is full.
 */
export async function addToWaitlist(circleId: string, userId: string): Promise<WaitlistStatus> {
  const circle = await getCircleById(circleId);
  if (!circle) {
    throw new Error("Circle not found");
  }
  if (circle.status !== "open") {
    throw new Error("Can only join waitlist for open circles");
  }

  // Ensure user is not already a member
  const { rows: memberCheck } = await query(
    "SELECT id FROM members WHERE circle_id = $1 AND user_id = $2 AND status IN ('active', 'pending')",
    [circleId, userId]
  );
  if (memberCheck.length > 0) {
    throw new Error("Already a member of this circle");
  }

  // Ensure circle is full
  const { rows: memberRows } = await query(
    "SELECT id FROM members WHERE circle_id = $1 AND status IN ('active', 'pending')",
    [circleId]
  );
  if (memberRows.length < circle.maxMembers) {
    throw new Error("Circle has spots available; join the circle directly");
  }

  // Add to waitlist
  await query(
    `INSERT INTO circle_waitlist (circle_id, user_id, joined_at)
     VALUES ($1, $2, NOW())
     ON CONFLICT (circle_id, user_id) DO NOTHING`,
    [circleId, userId]
  );

  const position = await getWaitlistPosition(circleId, userId);
  return { isOnWaitlist: true, position };
}

/**
 * Remove a user from a circle's waitlist.
 */
export async function removeFromWaitlist(circleId: string, userId: string): Promise<WaitlistStatus> {
  await query(
    "DELETE FROM circle_waitlist WHERE circle_id = $1 AND user_id = $2",
    [circleId, userId]
  );
  return { isOnWaitlist: false, position: null };
}

/**
 * Calculate the 1-based queue position of a user in the waitlist.
 */
export async function getWaitlistPosition(circleId: string, userId: string): Promise<number | null> {
  const { rows: check } = await query(
    "SELECT 1 FROM circle_waitlist WHERE circle_id = $1 AND user_id = $2",
    [circleId, userId]
  );
  if (check.length === 0) {
    return null;
  }

  const { rows } = await query<{ position: number }>(
    `SELECT COUNT(*)::int + 1 AS position
     FROM circle_waitlist
     WHERE circle_id = $1
       AND joined_at < (
         SELECT joined_at FROM circle_waitlist WHERE circle_id = $1 AND user_id = $2
       )`,
    [circleId, userId]
  );

  return rows[0]?.position ?? 1;
}

/**
 * Get the user ID of the first member in the waitlist queue (FIFO).
 */
export async function getFirstWaitlistMember(circleId: string): Promise<string | null> {
  const { rows } = await query<{ user_id: string }>(
    `SELECT user_id FROM circle_waitlist
     WHERE circle_id = $1
     ORDER BY joined_at ASC
     LIMIT 1`,
    [circleId]
  );
  return rows[0]?.user_id ?? null;
}

/**
 * Get waitlist status for a user.
 */
export async function getWaitlistStatus(circleId: string, userId: string): Promise<WaitlistStatus> {
  const position = await getWaitlistPosition(circleId, userId);
  return {
    isOnWaitlist: position !== null,
    position,
  };
}

/**
 * Admin override of automatic promotion order (Issue #434).
 * Higher priority is promoted first; ties fall back to FIFO by joined_at.
 */
export async function setWaitlistPriority(
  circleId: string,
  userId: string,
  priority: number
): Promise<void> {
  const { rowCount } = await query(
    "UPDATE circle_waitlist SET priority = $3 WHERE circle_id = $1 AND user_id = $2",
    [circleId, userId, priority]
  );
  if (!rowCount) throw new Error("User is not on the waitlist");
}

/**
 * List the waitlist for a circle in promotion order (priority DESC, then FIFO).
 */
export async function getWaitlistForCircle(circleId: string): Promise<WaitlistEntry[]> {
  const { rows } = await query<{
    user_id: string;
    joined_at: Date;
    priority: number | null;
    promoted_at: Date | null;
    acceptance_expires_at: Date | null;
  }>(
    `SELECT user_id, joined_at, priority, promoted_at, acceptance_expires_at
     FROM circle_waitlist
     WHERE circle_id = $1
     ORDER BY priority DESC NULLS LAST, joined_at ASC`,
    [circleId]
  );
  return rows.map((row) => ({
    userId: row.user_id,
    joinedAt: row.joined_at,
    priority: row.priority ?? 0,
    promotedAt: row.promoted_at,
    acceptanceExpiresAt: row.acceptance_expires_at,
  }));
}

/**
 * Admin: reorder the waitlist by assigning explicit priorities in the given order.
 * The first user in `orderedUserIds` gets the highest priority.
 */
export async function reorderWaitlist(circleId: string, orderedUserIds: string[]): Promise<void> {
  await transaction(async (q) => {
    const total = orderedUserIds.length;
    for (let i = 0; i < total; i++) {
      const userId = orderedUserIds[i];
      const priority = total - i;
      const { rowCount } = await q(
        "UPDATE circle_waitlist SET priority = $3 WHERE circle_id = $1 AND user_id = $2",
        [circleId, userId, priority]
      );
      if (!rowCount) {
        throw new Error(`User ${userId} is not on the waitlist`);
      }
    }
  });
}

/**
 * Admin: remove a member from the waitlist (thin wrapper for admin flows).
 */
export async function adminRemoveFromWaitlist(circleId: string, userId: string): Promise<WaitlistStatus> {
  return removeFromWaitlist(circleId, userId);
}

/**
 * Get the acceptance-window status for a promoted waitlisted user.
 */
export async function getWaitlistSlotStatus(circleId: string, userId: string): Promise<WaitlistSlotStatus> {
  const { rows } = await query<{ promoted_at: Date | null; acceptance_expires_at: Date | null }>(
    "SELECT promoted_at, acceptance_expires_at FROM circle_waitlist WHERE circle_id = $1 AND user_id = $2",
    [circleId, userId]
  );
  const row = rows[0];
  if (!row || !row.promoted_at) {
    return { isPromoted: false, acceptanceExpiresAt: null, isExpired: false };
  }
  const expiresAt = row.acceptance_expires_at;
  const isExpired = expiresAt ? new Date(expiresAt).getTime() <= Date.now() : false;
  return { isPromoted: true, acceptanceExpiresAt: expiresAt, isExpired };
}

/**
 * Accept an opened slot within the 24-hour acceptance window.
 * Adds the user as a pending member and removes them from the waitlist.
 */
export async function acceptWaitlistSlot(circleId: string, userId: string): Promise<void> {
  const status = await getWaitlistSlotStatus(circleId, userId);
  if (!status.isPromoted) {
    throw new Error("No open slot to accept");
  }
  if (status.isExpired) {
    throw new Error("Acceptance window has expired");
  }

  await transaction(async (q) => {
    await q(
      `INSERT INTO members (circle_id, user_id, status, joined_at)
       VALUES ($1, $2, 'pending', NOW())
       ON CONFLICT (circle_id, user_id) DO NOTHING`,
      [circleId, userId]
    );
    await q(
      "DELETE FROM circle_waitlist WHERE circle_id = $1 AND user_id = $2",
      [circleId, userId]
    );
  });
}

/**
 * Decline an opened slot (or let it lapse). Removes the user from the waitlist
 * and promotes the next eligible member if a slot is still open.
 */
export async function declineWaitlistSlot(circleId: string, userId: string): Promise<string | null> {
  await removeFromWaitlist(circleId, userId);
  return promoteNextWaitlistMember(circleId);
}

/**
 * Promote the next eligible waitlisted user when a slot opens (Issue #434).
 * Selection and marking happen in one transaction with a row lock so two
 * concurrent exits can never promote the same user twice.
 * Promoted users get a 24-hour acceptance window; expired promotions are
 * skipped and cleared so the next member can be offered the slot.
 * Returns the promoted user ID, or null when the waitlist is empty.
 */
export async function promoteNextWaitlistMember(circleId: string): Promise<string | null> {
  const userId = await transaction(async (q) => {
    // Clear expired promotions so they no longer block the queue
    await q(
      `DELETE FROM circle_waitlist
       WHERE circle_id = $1
         AND promoted_at IS NOT NULL
         AND acceptance_expires_at IS NOT NULL
         AND acceptance_expires_at <= NOW()`,
      [circleId]
    );

    const { rows } = await q<{ user_id: string }>(
      `SELECT user_id FROM circle_waitlist
       WHERE circle_id = $1 AND promoted_at IS NULL
       ORDER BY priority DESC NULLS LAST, joined_at ASC
       LIMIT 1
       FOR UPDATE SKIP LOCKED`,
      [circleId]
    );
    const next = rows[0]?.user_id ?? null;
    if (next) {
      await q(
        `UPDATE circle_waitlist
         SET promoted_at = NOW(),
             acceptance_expires_at = NOW() + ($3 || ' hours')::interval
         WHERE circle_id = $1 AND user_id = $2`,
        [circleId, next, WAITLIST_ACCEPTANCE_WINDOW_HOURS]
      );
    }
    return next;
  });

  if (userId) {
    const circle = await getCircleById(circleId);
    const appUrl = process.env.NEXT_PUBLIC_APP_URL ?? "http://localhost:3000";
    await notifyWaitlistSpotOpened(userId, circle?.name ?? "your circle", `${appUrl}/circles/${circleId}/join`);
    logger.info({ circleId, userId }, "Waitlist slot opened with 24h acceptance window");
  }
  return userId;
}
