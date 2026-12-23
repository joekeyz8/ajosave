import { randomBytes, createHash } from "crypto";
import { query } from "./db";

const REFRESH_TOKEN_TTL = 7 * 24 * 60 * 60; // 7 days in seconds
const ACCESS_TOKEN_TTL = 15 * 60; // 15 minutes in seconds

/**
 * Refresh-token verification is intentionally database-backed and has no
 * Redis dependency. During a Redis outage, session refresh must continue to
 * work by validating tokens against the `refresh_tokens` table.
 *
 * Errors from the database are logged and rethrown so callers (and the chaos
 * tests) can distinguish a DB failure from an invalid/expired token.
 */
function logRefreshTokenError(operation: string, error: unknown): void {
  console.error(
    `[refresh-tokens] ${operation} failed:`,
    error instanceof Error ? error.message : error
  );
}

/**
 * Generates a new refresh token and stores it in the database.
 * Returns the raw token (to be sent to client) and its hash (stored in DB).
 */
export async function generateRefreshToken(userId: string): Promise<string> {
  const token = randomBytes(32).toString("hex");
  const tokenHash = createHash("sha256").update(token).digest("hex");
  const expiresAt = new Date(Date.now() + REFRESH_TOKEN_TTL * 1000);

  await query(
    `INSERT INTO refresh_tokens (user_id, token_hash, expires_at)
     VALUES ($1, $2, $3)`,
    [userId, tokenHash, expiresAt]
  );

  return token;
}

/**
 * Verifies a refresh token and returns the user ID if valid.
 * Does NOT revoke the token (that happens separately on use).
 */
export async function verifyRefreshToken(token: string): Promise<string | null> {
  const tokenHash = createHash("sha256").update(token).digest("hex");

  let result: { rows: Array<{ user_id: string; revoked_at: string | null }> };
  try {
    result = await query<{ user_id: string; revoked_at: string | null }>(
      `SELECT user_id, revoked_at FROM refresh_tokens
       WHERE token_hash = $1 AND expires_at > NOW()`,
      [tokenHash]
    );
  } catch (error) {
    logRefreshTokenError("verifyRefreshToken", error);
    throw error;
  }

  const tokenRecord = result.rows[0];
  if (!tokenRecord || tokenRecord.revoked_at) {
    return null; // Token not found, expired, or revoked
  }

  return tokenRecord.user_id;
}

/**
 * Revokes a refresh token by marking it as revoked.
 * Called after successfully using a token to issue a new one.
 */
export async function revokeRefreshToken(token: string): Promise<void> {
  const tokenHash = createHash("sha256").update(token).digest("hex");

  try {
    await query(
      `UPDATE refresh_tokens SET revoked_at = NOW()
       WHERE token_hash = $1`,
      [tokenHash]
    );
  } catch (error) {
    logRefreshTokenError("revokeRefreshToken", error);
    throw error;
  }
}

/**
 * Revokes all refresh tokens for a user (used on logout).
 */
export async function revokeAllUserTokens(userId: string): Promise<void> {
  try {
    await query(
      `UPDATE refresh_tokens SET revoked_at = NOW()
       WHERE user_id = $1 AND revoked_at IS NULL`,
      [userId]
    );
  } catch (error) {
    logRefreshTokenError("revokeAllUserTokens", error);
    throw error;
  }
}

/**
 * Cleans up expired refresh tokens from the database.
 * Should be run periodically via a cron job.
 */
export async function cleanupExpiredTokens(): Promise<number> {
  try {
    const result = await query<{ count: number }>(
      `DELETE FROM refresh_tokens WHERE expires_at < NOW() RETURNING COUNT(*) as count`
    );

    return result.rows[0]?.count ?? 0;
  } catch (error) {
    logRefreshTokenError("cleanupExpiredTokens", error);
    throw error;
  }
}

/**
 * Gets token expiry times for JWT claims.
 */
export function getTokenExpiries(): {
  accessTokenExpires: number;
  refreshTokenExpires: number;
} {
  const now = Math.floor(Date.now() / 1000);
  return {
    accessTokenExpires: now + ACCESS_TOKEN_TTL,
    refreshTokenExpires: now + REFRESH_TOKEN_TTL,
  };
}

export { REFRESH_TOKEN_TTL, ACCESS_TOKEN_TTL };
