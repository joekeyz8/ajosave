import logger from "@/lib/logger";
import { query } from "@/lib/db";

// Score adjustments
const SCORE_INCREMENT = 5; // Points added on-time contribution
const SCORE_DECREMENT = 10; // Points deducted on missed contribution
const MIN_SCORE = 0;
const MAX_SCORE = 100;
const DECAY_PERIOD_DAYS = 180; // Score decays linearly to 0 over 6 months of inactivity
const DAY_MS = 24 * 60 * 60 * 1000;
const WAIVER_MIN_REPUTATION = 70; // Score must be strictly greater than this to qualify

// Contribution streak milestones (issue #591)
export const STREAK_MILESTONES = [3, 6, 12] as const;
const STREAK_BONUS_POINTS: Record<number, number> = {
  3: 5,
  6: 10,
  12: 20,
};

export interface MemberStreak {
  streakCount: number;
  badges: number[];
  nextMilestone: number | null;
}

/**
 * Update user reputation score when a contribution is confirmed.
 * Called after successful payment confirmation.
 */
export async function incrementReputationOnContribution(userId: string): Promise<number> {
  const { rows } = await query<{ reputation_score: number }>(
    `UPDATE users 
     SET reputation_score = LEAST(reputation_score + $1, $2)
     WHERE id = $3
     RETURNING reputation_score`,
    [SCORE_INCREMENT, MAX_SCORE, userId]
  );

  return rows[0]?.reputation_score ?? 0;
}

/**
 * Update user reputation score when a contribution is missed/defaulted.
 * Called when processing missed contributions.
 */
export async function decrementReputationOnMissedContribution(userId: string): Promise<number> {
  const { rows } = await query<{ reputation_score: number }>(
    `UPDATE users 
     SET reputation_score = GREATEST(reputation_score - $1, $2)
     WHERE id = $3
     RETURNING reputation_score`,
    [SCORE_DECREMENT, MIN_SCORE, userId]
  );

  return rows[0]?.reputation_score ?? 0;
}

/**
 * Record an on-time contribution for a member in a circle and update their
 * contribution streak (issue #591).
 *
 * The streak increments by one; when it reaches a milestone (3, 6, 12 cycles)
 * the member receives bonus reputation points. A missed contribution resets
 * the streak via `resetContributionStreak`; grace period usage does not.
 *
 * @returns The member's updated streak count and any newly earned badges
 */
export async function recordContributionStreak(
  memberId: string,
  circleId: string
): Promise<MemberStreak> {
  const { rows } = await query<{ streak_count: number }>(
    `INSERT INTO contribution_streaks (member_id, circle_id, streak_count, last_contribution_at)
     VALUES ($1, $2, 1, NOW())
     ON CONFLICT (member_id, circle_id)
     DO UPDATE SET streak_count = contribution_streaks.streak_count + 1,
                   last_contribution_at = NOW(),
                   updated_at = NOW()
     RETURNING streak_count`,
    [memberId, circleId]
  );

  const streakCount = rows[0]?.streak_count ?? 1;
  const bonus = STREAK_BONUS_POINTS[streakCount];

  if (bonus) {
    const { rows: memberRows } = await query<{ user_id: string }>(
      `SELECT user_id FROM members WHERE id = $1`,
      [memberId]
    );
    const userId = memberRows[0]?.user_id;
    if (userId) {
      await query(
        `UPDATE users
         SET reputation_score = LEAST(reputation_score + $1, $2)
         WHERE id = $3`,
        [bonus, MAX_SCORE, userId]
      );
      await query(
        `INSERT INTO reputation_score_history (user_id, previous_score, new_score, reason)
         SELECT id, GREATEST(reputation_score - $1, $2), reputation_score, 'streak_milestone'
         FROM users WHERE id = $3`,
        [bonus, MIN_SCORE, userId]
      );
    }
  }

  return {
    streakCount,
    badges: STREAK_MILESTONES.filter((m) => streakCount >= m),
    nextMilestone: STREAK_MILESTONES.find((m) => streakCount < m) ?? null,
  };
}

/**
 * Reset a member's contribution streak in a circle after a missed
 * contribution (issue #591). Grace period usage must not call this.
 */
export async function resetContributionStreak(memberId: string, circleId: string): Promise<void> {
  await query(
    `UPDATE contribution_streaks
     SET streak_count = 0, updated_at = NOW()
     WHERE member_id = $1 AND circle_id = $2`,
    [memberId, circleId]
  );
}

/**
 * Get a member's contribution streak count and earned milestone badges for a
 * circle, for display on the member profile and circle member list (issue #591).
 */
export async function getMemberStreak(memberId: string, circleId: string): Promise<MemberStreak> {
  const { rows } = await query<{ streak_count: number }>(
    `SELECT streak_count FROM contribution_streaks
     WHERE member_id = $1 AND circle_id = $2`,
    [memberId, circleId]
  );

  const streakCount = rows[0]?.streak_count ?? 0;

  return {
    streakCount,
    badges: STREAK_MILESTONES.filter((m) => streakCount >= m),
    nextMilestone: STREAK_MILESTONES.find((m) => streakCount < m) ?? null,
  };
}

/**
 * Get user's current reputation score.
 */
export async function getUserReputation(userId: string): Promise<number> {
  const { rows } = await query<{ reputation_score: number }>(
    `SELECT reputation_score FROM users WHERE id = $1`,
    [userId]
  );

  return rows[0]?.reputation_score ?? 0;
}

/**
 * Check if user meets the minimum reputation requirement for a circle.
 */
export async function checkReputationGate(
  userId: string,
  requiredScore: number
): Promise<{ eligible: boolean; currentScore: number }> {
  const currentScore = await getUserReputation(userId);

  return {
    eligible: currentScore >= requiredScore,
    currentScore,
  };
}

/**
 * Evaluate eligibility for the one-time first-missed-contribution penalty waiver (issue #603).
 *
 * A member qualifies when their reputation score is strictly greater than 70 and
 * they have never had a penalty waived before. Callers should invoke this before
 * charging a penalty on a missed contribution.
 */
export async function checkPenaltyWaiverEligibility(
  userId: string
): Promise<{ eligible: boolean; reputationScore: number; hasPreviousWaiver: boolean }> {
  const reputationScore = await getUserReputation(userId);

  const { rows } = await query<{ count: string }>(
    `SELECT COUNT(*)::text AS count FROM penalties
     WHERE user_id = $1 AND waived = true`,
    [userId]
  );
  const hasPreviousWaiver = Number(rows[0]?.count ?? 0) > 0;

  return {
    eligible: reputationScore > WAIVER_MIN_REPUTATION && !hasPreviousWaiver,
    reputationScore,
    hasPreviousWaiver,
  };
}

/**
 * Calculate reputation level label based on score.
 */
export function getReputationLevel(score: number): string {
  if (score >= 80) return "Excellent";
  if (score >= 60) return "Good";
  if (score >= 40) return "Fair";
  return "Building";
}

/**
 * Apply linear reputation decay for inactive members (issue #441).
 *
 * Inactivity is measured from the member's last confirmed contribution (or
 * account creation). The score decays linearly from its value at the start of
 * the inactivity period down to 0 after 6 months, never going negative. Each
 * change is recorded in `reputation_score_history` for audit purposes.
 * Intended to run nightly; repeated runs are idempotent.
 *
 * @returns Number of users whose score was decayed
 */
export async function applyReputationDecay(now: Date = new Date()): Promise<number> {
  const { rows: users } = await query<{ id: string; score: number; lastActive: Date }>(
    `SELECT u.id, u.reputation_score AS score,
            COALESCE(MAX(c.created_at), u.created_at) AS "lastActive"
     FROM users u
     LEFT JOIN members m ON m.user_id = u.id
     LEFT JOIN contributions c ON c.member_id = m.id AND c.status = 'confirmed'
     WHERE u.reputation_score > $1
     GROUP BY u.id
     HAVING COALESCE(MAX(c.created_at), u.created_at) < $2`,
    [MIN_SCORE, new Date(now.getTime() - DAY_MS)]
  );

  let decayed = 0;
  for (const user of users) {
    const lastActive = new Date(user.lastActive);
    const { rows: history } = await query<{ base_score: number }>(
      `SELECT base_score FROM reputation_score_history
       WHERE user_id = $1 AND reason = 'inactivity_decay' AND created_at > $2
       ORDER BY created_at DESC LIMIT 1`,
      [user.id, lastActive]
    );
    const base = history[0]?.base_score ?? user.score;
    const inactiveDays = Math.min(
      Math.floor((now.getTime() - lastActive.getTime()) / DAY_MS),
      DECAY_PERIOD_DAYS
    );
    const target = Math.max(MIN_SCORE, Math.floor(base * (1 - inactiveDays / DECAY_PERIOD_DAYS)));
    if (target >= user.score) continue;

    const { rowCount } = await query(
      `WITH updated AS (
         UPDATE users SET reputation_score = $2
         WHERE id = $1 AND reputation_score = $3
         RETURNING id
       )
       INSERT INTO reputation_score_history (user_id, previous_score, new_score, base_score, reason)
       SELECT id, $3, $2, $4, 'inactivity_decay' FROM updated`,
      [user.id, target, user.score, base]
    );
    if (rowCount) decayed++;
  }

  return decayed;
}
