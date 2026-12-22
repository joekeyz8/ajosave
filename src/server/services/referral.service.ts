import logger from "@/lib/logger";
/**
 * Referral fraud controls service.
 *
 * Issue #227 — Referral code validation and fraud prevention
 *
 * Fraud checks implemented:
 *  1. Self-referral prevention — a user cannot use their own referral code (→ 422)
 *  2. Code deactivated — admin can disable a referral code (→ 422)
 *  3. Use-limit enforcement — each code is limited to N uses (configurable, default: 10)
 *  4. Phone already registered — users with an existing account cannot use a referral code
 *  5. Duplicate prevention — a user can only be referred once
 *  6. Velocity limit — max 5 referrals per referrer per 24 h window
 *  7. IP-based abuse — max 3 referrals from the same IP in 24 h
 *  8. Suspicious patterns — flagged in audit_logs for admin review
 *
 * Reward rules (Issue #227):
 *  - Reward is NOT granted at validation time; it is granted by grantReferralReward()
 *    once the referee makes their first confirmed contribution.
 *
 * All fraud events are written to `referral_fraud_audit_log` for observability.
 */

import { randomUUID } from "crypto";
import { query, transaction } from "@/lib/db";
import { logAuditAction } from "./audit.service";

// ─── Types ────────────────────────────────────────────────────────────────────

export type ReferralFraudReason =
  | "SELF_REFERRAL"
  | "ALREADY_REFERRED"
  | "VELOCITY_LIMIT"
  | "IP_LIMIT"
  | "INVALID_CODE"
  | "CODE_DEACTIVATED"
  | "USE_LIMIT_EXCEEDED"
  | "PHONE_ALREADY_REGISTERED"
  | "SAME_DEVICE"
  | "UNKNOWN";

export class ReferralFraudError extends Error {
  constructor(
    public readonly reason: ReferralFraudReason,
    message: string
  ) {
    super(message);
    this.name = "ReferralFraudError";
  }
}

export interface ReferralValidationResult {
  valid: true;
  referrerId: string;
  referralCode: string;
}

export interface ReferralStats {
  referralCode: string;
  totalReferrals: number;
  referralsLast24h: number;
  referredBy: string | null;
}

export interface ReferralDashboard {
  referralCode: string;
  referralLink: string;
  invitesSent: number;
  joined: number;
  rewardsEarned: number;
  rewardsPending: number;
  referredBy: string | null;
}

export interface ReferralFraudRule {
  id: string;
  label: string;
  description: string;
}

/** Fraud prevention rules surfaced to users in the referral UI (Issue #569). */
export const REFERRAL_FRAUD_RULES: readonly ReferralFraudRule[] = [
  {
    id: "household",
    label: "1 referral per household",
    description: "Only one referral reward is granted per household.",
  },
  {
    id: "self_referral",
    label: "No self-referrals",
    description: "You cannot use your own referral code.",
  },
  {
    id: "new_users",
    label: "New users only",
    description: "Referral codes can only be used during account creation.",
  },
  {
    id: "velocity",
    label: `Max ${VELOCITY_LIMIT_PER_24H} referrals per 24 hours`,
    description: "Referral velocity is limited to prevent abuse.",
  },
  {
    id: "ip_limit",
    label: `Max ${IP_LIMIT_PER_24H} referrals per network per 24 hours`,
    description: "Too many referrals from the same network are blocked.",
  },
  {
    id: "use_limit",
    label: "Limited code uses",
    description: "Each referral code can only be used a limited number of times.",
  },
] as const;

/** Reward credited to the referrer when the referee's first contribution is confirmed. */
export const REFERRAL_REWARD_REPUTATION = 5;
=======

// ─── Velocity / use-limit thresholds ─────────────────────────────────────────

const VELOCITY_LIMIT_PER_24H = 5;   // max referrals a referrer can make per 24 h
const IP_LIMIT_PER_24H = 3;         // max referrals from one IP per 24 h
const MAX_REFERRAL_STRIKES = 3;     // strikes before a referrer is suspended (Issue #439)

/** Default maximum times a single referral code can be used (Issue #227, configurable via env). */
function getMaxUses(): number {
  const env = parseInt(process.env.REFERRAL_MAX_USES ?? "10", 10);
  return Number.isFinite(env) && env > 0 ? env : 10;
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

/**
 * Log a fraud event to the audit table.
 * Never throws — audit failures are logged to console and swallowed so they
 * don't block the calling flow.
 */
async function logFraudEvent(opts: {
  referrerId: string | null;
  suspectUserId: string | null;
  referralCode: string | null;
  reason: ReferralFraudReason;
  ipAddress: string | null;
  metadata?: Record<string, unknown>;
}): Promise<void> {
  try {
    await query(
      `INSERT INTO referral_fraud_audit_log
         (id, referrer_id, suspect_user_id, referral_code, reason, ip_address, metadata, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, NOW())`,
      [
        randomUUID(),
        opts.referrerId,
        opts.suspectUserId,
        opts.referralCode,
        opts.reason,
        opts.ipAddress,
        JSON.stringify(opts.metadata ?? {}),
      ]
    );
  } catch (err) {
    logger.error("[referral.service] Failed to write fraud audit log:", err);
  }
}

/**
 * Flag a suspicious referral pattern in the main audit_logs table so that
 * admin dashboards and alerting pipelines surface it (Issue #227).
 * Never throws.
 */
async function flagSuspiciousPattern(opts: {
  actorId: string;
  targetId: string;
  reason: ReferralFraudReason;
  ipAddress: string | null;
  metadata?: Record<string, unknown>;
}): Promise<void> {
  try {
    await logAuditAction(opts.actorId, "OTHER", "USER", opts.targetId, {
      details: {
        event: "REFERRAL_SUSPICIOUS_PATTERN",
        reason: opts.reason,
        ...opts.metadata,
      },
      ipAddress: opts.ipAddress ?? undefined,
    });
  } catch (err) {
    logger.error("[referral.service] Failed to write suspicious pattern audit log:", err);
  }
}

// ─── Core service functions ───────────────────────────────────────────────────

/**
 * Validate a referral code and apply fraud checks before recording the referral.
 *
 * Called when a new user submits a referral code (e.g. during sign-up or from
 * the referral page).  On success the referral row is inserted (without
 * granting the reward yet — that happens via grantReferralReward()).
 *
 * @param code          The referral code submitted by the new user
 * @param newUserId     The user ID of the person being referred
 * @param ipAddress     IP address of the request (for IP-velocity check), or null
 * @throws ReferralFraudError if any fraud check fails
 * @throws Error if the code is invalid or DB ops fail
 */
export async function validateReferral(
  code: string,
  newUserId: string,
  ipAddress: string | null = null
): Promise<ReferralValidationResult> {
  return await transaction(async (q) => {
    // ── 1. Look up the referrer ──────────────────────────────────────────────
    const { rows: referrerRows } = await q<{
      id: string;
      referral_code: string;
      referral_code_active: boolean;
      referral_use_limit: number | null;
    }>(
      `SELECT id, referral_code, referral_code_active, referral_use_limit
       FROM users
       WHERE referral_code = $1
       FOR SHARE`,
      [code.toUpperCase()]
    );

    if (!referrerRows[0]) {
      await logFraudEvent({
        referrerId: null,
        suspectUserId: newUserId,
        referralCode: code,
        reason: "INVALID_CODE",
        ipAddress,
      });
      throw new ReferralFraudError("INVALID_CODE", "Invalid referral code.");
    }

    const referrerId = referrerRows[0].id;
    const referralCode = referrerRows[0].referral_code;

    // ── 2. Code deactivation check (admin can disable codes) — Issue #227 ────
    if (!referrerRows[0].referral_code_active) {
      await logFraudEvent({
        referrerId,
        suspectUserId: newUserId,
        referralCode,
        reason: "CODE_DEACTIVATED",
        ipAddress,
      });
      throw new ReferralFraudError("CODE_DEACTIVATED", "This referral code has been deactivated.");
    }

    // ── 3. Self-referral check (returns 422) — Issue #227 ────────────────────
    if (referrerId === newUserId) {
      await logFraudEvent({
        referrerId,
        suspectUserId: newUserId,
        referralCode,
        reason: "SELF_REFERRAL",
        ipAddress,
      });
      throw new ReferralFraudError("SELF_REFERRAL", "You cannot use your own referral code.");
    }

    // ── 4. Phone already registered check — Issue #227 ───────────────────────
    // A user who already has an account (non-null created_at on their record)
    // should not be able to use a referral code; the referral scheme is for
    // NEW users only.
    const { rows: newUserRows } = await q<{ created_at: Date; referred_by: string | null }>(
      "SELECT created_at, referred_by FROM users WHERE id = $1",
      [newUserId]
    );
    // If the user was created more than 24 h ago they are not a new user
    const userCreatedAt = newUserRows[0]?.created_at;
    const isExistingUser =
      userCreatedAt &&
      Date.now() - new Date(userCreatedAt).getTime() > 24 * 60 * 60 * 1000;

    if (isExistingUser) {
      await logFraudEvent({
        referrerId,
        suspectUserId: newUserId,
        referralCode,
        reason: "PHONE_ALREADY_REGISTERED",
        ipAddress,
      });
      await flagSuspiciousPattern({
        actorId: newUserId,
        targetId: referrerId,
        reason: "PHONE_ALREADY_REGISTERED",
        ipAddress,
        metadata: { referralCode },
      });
      throw new ReferralFraudError(
        "PHONE_ALREADY_REGISTERED",
        "Referral codes can only be used during account creation."
      );
    }

    // ── 5. Duplicate referral check ──────────────────────────────────────────
    const { rows: existingRows } = await q<{ id: string }>(
      "SELECT id FROM referrals WHERE referred_id = $1 LIMIT 1",
      [newUserId]
    );
    if (existingRows[0]) {
      await logFraudEvent({
        referrerId,
        suspectUserId: newUserId,
        referralCode,
        reason: "ALREADY_REFERRED",
        ipAddress,
      });
      throw new ReferralFraudError("ALREADY_REFERRED", "You have already used a referral code.");
    }

    // ── 6. Per-code use-limit check — Issue #227 ─────────────────────────────
    const maxUses =
      referrerRows[0].referral_use_limit != null
        ? referrerRows[0].referral_use_limit
        : getMaxUses();

    const { rows: useCountRows } = await q<{ count: string }>(
      "SELECT COUNT(*) AS count FROM referrals WHERE referrer_id = $1",
      [referrerId]
    );
    const totalUses = parseInt(useCountRows[0]?.count ?? "0", 10);

    if (totalUses >= maxUses) {
      await logFraudEvent({
        referrerId,
        suspectUserId: newUserId,
        referralCode,
        reason: "USE_LIMIT_EXCEEDED",
        ipAddress,
        metadata: { totalUses, maxUses },
      });
      await flagSuspiciousPattern({
        actorId: newUserId,
        targetId: referrerId,
        reason: "USE_LIMIT_EXCEEDED",
        ipAddress,
        metadata: { totalUses, maxUses },
      });
      throw new ReferralFraudError(
        "USE_LIMIT_EXCEEDED",
        "This referral code has reached its maximum number of uses."
      );
    }

    // ── 7. Velocity check (referrer) — max 5 referrals in 24 h ───────────────
    const { rows: velocityRows } = await q<{ count: string }>(
      `SELECT COUNT(*) AS count
       FROM referrals
       WHERE referrer_id = $1
         AND created_at > NOW() - INTERVAL '24 hours'`,
      [referrerId]
    );
    const referralsLast24h = parseInt(velocityRows[0]?.count ?? "0", 10);

    if (referralsLast24h >= VELOCITY_LIMIT_PER_24H) {
      await logFraudEvent({
        referrerId,
        suspectUserId: newUserId,
        referralCode,
        reason: "VELOCITY_LIMIT",
        ipAddress,
        metadata: { referralsLast24h, limit: VELOCITY_LIMIT_PER_24H },
      });
      await flagSuspiciousPattern({
        actorId: referrerId,
        targetId: newUserId,
        reason: "VELOCITY_LIMIT",
        ipAddress,
        metadata: { referralsLast24h, limit: VELOCITY_LIMIT_PER_24H },
      });
      throw new ReferralFraudError(
        "VELOCITY_LIMIT",
        "Referral velocity limit exceeded. Please try again later."
      );
    }

    // ── 8. IP-address velocity check — max 3 referrals from same IP in 24 h ──
    if (ipAddress) {
      const { rows: ipRows } = await q<{ count: string }>(
        `SELECT COUNT(*) AS count
         FROM referral_fraud_audit_log
         WHERE ip_address = $1
           AND reason != 'INVALID_CODE'
           AND created_at > NOW() - INTERVAL '24 hours'`,
        [ipAddress]
      );
      const ipReferrals = parseInt(ipRows[0]?.count ?? "0", 10);

      if (ipReferrals >= IP_LIMIT_PER_24H) {
        await logFraudEvent({
          referrerId,
          suspectUserId: newUserId,
          referralCode,
          reason: "IP_LIMIT",
          ipAddress,
          metadata: { ipReferrals, limit: IP_LIMIT_PER_24H },
        });
        await flagSuspiciousPattern({
          actorId: newUserId,
          targetId: referrerId,
          reason: "IP_LIMIT",
          ipAddress,
          metadata: { ipReferrals, limit: IP_LIMIT_PER_24H },
        });
        throw new ReferralFraudError(
          "IP_LIMIT",
          "Too many referrals from this network. Please try again later."
        );
      }
    }

    // ── All checks passed — record the referral (reward granted later) ────────
    // NOTE: referred_by is updated; reward is NOT granted until first contribution
    // (see grantReferralReward). rewarded stays FALSE, rewarded_at stays NULL.
    await q("UPDATE users SET referred_by = $1 WHERE id = $2", [referrerId, newUserId]);

    await q(
      `INSERT INTO referrals (id, referrer_id, referred_id, rewarded, rewarded_at, created_at)
       VALUES ($1, $2, $3, FALSE, NULL, NOW())
       ON CONFLICT DO NOTHING`,
      [randomUUID(), referrerId, newUserId]
    );

    return {
      valid: true as const,
      referrerId,
      referralCode,
    };
  });
}

/**
 * Grant the referral reward to the referrer after the referee completes their
 * first confirmed contribution (Issue #227).
 *
 * This is idempotent — calling it multiple times for the same referral is safe.
 * Should be called from the contribution webhook / confirmation handler.
 *
 * @param referredUserId  The user ID of the person who was referred
 */
export async function grantReferralReward(referredUserId: string): Promise<void> {
  const outcome = await transaction(async (q) => {
    // Look up the referral record; skip if not found or already rewarded
    const { rows: referralRows } = await q<{
      id: string;
      referrer_id: string;
      rewarded: boolean;
      flagged_for_review: boolean;
    }>(
      `SELECT id, referrer_id, rewarded, flagged_for_review
       FROM referrals
       WHERE referred_id = $1
       FOR UPDATE`,
      [referredUserId]
    );

    const referral = referralRows[0];
    if (!referral || referral.rewarded || referral.flagged_for_review) return null;

    // ── Claim-time fraud checks (Issue #439) ────────────────────────────────
    const { rows: userRows } = await q<{
      id: string;
      phone: string | null;
      email: string | null;
      device_fingerprint: string | null;
      referral_suspended: boolean;
    }>(
      `SELECT id, phone, email, device_fingerprint, referral_suspended
       FROM users WHERE id = ANY($1::varchar[])`,
      [[referral.referrer_id, referredUserId]]
    );
    const referrer = userRows.find((u) => u.id === referral.referrer_id);
    const referee = userRows.find((u) => u.id === referredUserId);
    if (!referrer || !referee || referrer.referral_suspended) return null;

    const same = (a: string | null, b: string | null) =>
      !!a && !!b && a.trim().toLowerCase() === b.trim().toLowerCase();

    if (same(referrer.phone, referee.phone) || same(referrer.email, referee.email)) {
      const { rows: strikeRows } = await q<{ referral_strikes: number }>(
        `UPDATE users
         SET referral_strikes = referral_strikes + 1,
             referral_suspended = (referral_strikes + 1) >= $2
         WHERE id = $1
         RETURNING referral_strikes`,
        [referrer.id, MAX_REFERRAL_STRIKES]
      );
      const strikes = strikeRows[0]?.referral_strikes ?? 0;
      return {
        fraud: "SELF_REFERRAL" as const,
        referral,
        strikes,
        suspended: strikes >= MAX_REFERRAL_STRIKES,
      };
    }

    if (same(referrer.device_fingerprint, referee.device_fingerprint)) {
      await q(`UPDATE referrals SET flagged_for_review = TRUE WHERE id = $1`, [referral.id]);
      return { fraud: "SAME_DEVICE" as const, referral, strikes: 0, suspended: false };
    }

    // Mark as rewarded (idempotent: only the first caller flips rewarded FALSE -> TRUE)
    const { rows: updatedRows } = await q<{ id: string }>(
      `UPDATE referrals
       SET rewarded = TRUE, rewarded_at = NOW()
       WHERE id = $1 AND rewarded = FALSE
       RETURNING id`,
      [referral.id]
    );
    if (!updatedRows[0]) return null;

    // Credit the referrer's reward balance (+5 reputation, capped at 100)
    await q(
      "UPDATE users SET reputation_score = LEAST(reputation_score + $2, 100) WHERE id = $1",
      [referral.referrer_id, REFERRAL_REWARD_REPUTATION]
    );
    return null;
  });

  if (!outcome) return;

  const metadata = {
    stage: "CLAIM",
    referralId: outcome.referral.id,
    strikes: outcome.strikes,
    suspended: outcome.suspended,
    manualReview: outcome.fraud === "SAME_DEVICE",
  };
  await logFraudEvent({
    referrerId: outcome.referral.referrer_id,
    suspectUserId: referredUserId,
    referralCode: null,
    reason: outcome.fraud,
    ipAddress: null,
    metadata,
  });
  await flagSuspiciousPattern({
    actorId: outcome.referral.referrer_id,
    targetId: referredUserId,
    reason: outcome.fraud,
    ipAddress: null,
    metadata,
  });
}

/**
 * Check whether a referrer shows signs of abuse (for admin / review tooling).
 *
 * Returns all fraud events attributed to this referrer in the last 7 days,
 * and a summary of their referral velocity.
 */
export async function checkReferralFraud(referrerId: string): Promise<{
  isSuspicious: boolean;
  fraudEventsLast7d: number;
  referralsLast24h: number;
  reasons: ReferralFraudReason[];
}> {
  const [fraudRows, velocityRows] = await Promise.all([
    query<{ reason: string; count: string }>(
      `SELECT reason, COUNT(*) AS count
       FROM referral_fraud_audit_log
       WHERE referrer_id = $1
         AND created_at > NOW() - INTERVAL '7 days'
       GROUP BY reason`,
      [referrerId]
    ),
    query<{ count: string }>(
      `SELECT COUNT(*) AS count
       FROM referrals
       WHERE referrer_id = $1
         AND created_at > NOW() - INTERVAL '24 hours'`,
      [referrerId]
    ),
  ]);

  const fraudEventsLast7d = fraudRows.rows.reduce(
    (sum, row) => sum + parseInt(row.count, 10),
    0
  );
  const referralsLast24h = parseInt(velocityRows.rows[0]?.count ?? "0", 10);
  const reasons = fraudRows.rows.map((row) => row.reason as ReferralFraudReason);

  return {
    isSuspicious: fraudEventsLast7d > 0 || referralsLast24h >= VELOCITY_LIMIT_PER_24H,
    fraudEventsLast7d,
    referralsLast24h,
    reasons,
  };
}

/**
 * Get referral statistics for a user.
 *
 * Lazily generates a referral code if the user doesn't have one yet.
 */
export async function getReferralStats(userId: string): Promise<ReferralStats> {
  // Lazily generate a referral code if the user doesn't have one
  const { rows: userRows } = await query<{
    referral_code: string | null;
    referred_by: string | null;
  }>("SELECT referral_code, referred_by FROM users WHERE id = $1", [userId]);

  let code = userRows[0]?.referral_code ?? null;

  if (!code) {
    // Generate a unique 8-char hex code
    const { randomBytes } = await import("crypto");
    code = randomBytes(4).toString("hex").toUpperCase();
    await query("UPDATE users SET referral_code = $1 WHERE id = $2", [code, userId]);
  }

  const [countRows, last24hRows, referredByRows] = await Promise.all([
    query<{ count: string }>(
      "SELECT COUNT(*)::text AS count FROM referrals WHERE referrer_id = $1",
      [userId]
    ),
    query<{ count: string }>(
      `SELECT COUNT(*)::text AS count
       FROM referrals
       WHERE referrer_id = $1
         AND created_at > NOW() - INTERVAL '24 hours'`,
      [userId]
    ),
    userRows[0]?.referred_by
      ? query<{ display_name: string }>(
          "SELECT display_name FROM users WHERE id = $1",
          [userRows[0].referred_by]
        )
      : Promise.resolve({ rows: [] as { display_name: string }[] }),
  ]);

  return {
    referralCode: code,
    totalReferrals: parseInt(countRows.rows[0]?.count ?? "0", 10),
    referralsLast24h: parseInt(last24hRows.rows[0]?.count ?? "0", 10),
    referredBy: (referredByRows as { rows: { display_name: string }[] }).rows[0]?.display_name ?? null,
  };
}

/**
 * Build the shareable referral link for a referral code (Issue #569).
 */
export function buildReferralLink(code: string): string {
  const base =
    process.env.NEXT_PUBLIC_APP_URL?.replace(/\/+$/, "") ||
    process.env.APP_URL?.replace(/\/+$/, "") ||
    "";
  return `${base}/signup?ref=${encodeURIComponent(code)}`;
}

/**
 * Get the referral tracking dashboard for a user (Issue #569).
 *
 * - invitesSent: total referrals recorded for this referrer
 * - joined: referrals where the referee has completed their first contribution
 *   (i.e. the reward has been granted)
 * - rewardsEarned: rewards already credited to the referrer
 * - rewardsPending: rewards awaiting the referee's first contribution
 */
export async function getReferralDashboard(userId: string): Promise<ReferralDashboard> {
  const stats = await getReferralStats(userId);

  const { rows } = await query<{ joined: string; pending: string }>(
    `SELECT
       COUNT(*) FILTER (WHERE rewarded = TRUE)::text AS joined,
       COUNT(*) FILTER (WHERE rewarded = FALSE AND flagged_for_review = FALSE)::text AS pending
     FROM referrals
     WHERE referrer_id = $1`,
    [userId]
  );

  const joined = parseInt(rows[0]?.joined ?? "0", 10);
  const pending = parseInt(rows[0]?.pending ?? "0", 10);

  return {
    referralCode: stats.referralCode,
    referralLink: buildReferralLink(stats.referralCode),
    invitesSent: stats.totalReferrals,
    joined,
    rewardsEarned: joined * REFERRAL_REWARD_REPUTATION,
    rewardsPending: pending * REFERRAL_REWARD_REPUTATION,
    referredBy: stats.referredBy,
  };
}
