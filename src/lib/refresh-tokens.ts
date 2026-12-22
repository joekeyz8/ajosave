import { randomBytes, createHash } from "crypto";
import { query } from "./db";

const REFRESH_TOKEN_TTL = 7 * 24 * 60 * 60; // 7 days in seconds
const ACCESS_TOKEN_TTL = 15 * 60; // 15 minutes in seconds

/**
 * Inputs used to derive a device fingerprint for refresh token binding.
 * The fingerprint is a SHA-256 hash of the user-agent and screen resolution,
 * so the raw values are never stored in the database.
 */
export interface DeviceFingerprintInput {
  userAgent: string;
  screenResolution: string;
}

/**
 * Computes a stable, hashed device fingerprint from the user-agent and
 * screen resolution. Returns a hex-encoded SHA-256 digest.
 */
export function computeDeviceFingerprint(input: DeviceFingerprintInput): string {
  const normalized = `${input.userAgent.trim().toLowerCase()}|${input.screenResolution.trim().toLowerCase()}`;
  return createHash("sha256").update(normalized).digest("hex");
}

/**
 * Options for refresh token generation.
 * Binding is opt-in: when `bindToDevice` is false (e.g. users on shared/VPN
 * IPs who disabled it in settings), no fingerprint is stored and verification
 * skips the fingerprint comparison.
 */
export interface GenerateRefreshTokenOptions {
  deviceFingerprint?: string;
  bindToDevice?: boolean;
}

/**
 * Emits an alert when a refresh token is presented from a different device
 * fingerprint than the one it was bound to. This indicates possible token
 * theft/replay; all tokens for the user are revoked before alerting.
 */
function emitTokenBindingAlert(userId: string, tokenHash: string): void {
  const alert = {
    type: "refresh_token_binding_mismatch",
    severity: "high",
    message:
      "Refresh token presented from a different device fingerprint; possible token theft. All refresh tokens for the user have been revoked.",
    userId,
    tokenHash,
    timestamp: new Date().toISOString(),
  };
  console.error("[SECURITY ALERT]", JSON.stringify(alert));
}

/**
 * Generates a new refresh token and stores it in the database.
 * Returns the raw token (to be sent to client) and its hash (stored in DB).
 * When device binding is enabled, the hashed device fingerprint is stored
 * alongside the token so it can be verified on use.
 */
export async function generateRefreshToken(
  userId: string,
  options: GenerateRefreshTokenOptions = {}
): Promise<string> {
  const token = randomBytes(32).toString("hex");
  const tokenHash = createHash("sha256").update(token).digest("hex");
  const expiresAt = new Date(Date.now() + REFRESH_TOKEN_TTL * 1000);
  const bindToDevice = options.bindToDevice === true;
  const deviceFingerprint = bindToDevice ? options.deviceFingerprint ?? null : null;

  await query(
    `INSERT INTO refresh_tokens (user_id, token_hash, expires_at, device_fingerprint, bind_to_device)
     VALUES ($1, $2, $3, $4, $5)`,
    [userId, tokenHash, expiresAt, deviceFingerprint, bindToDevice]
  );

  return token;
}

/**
 * Verifies a refresh token and returns the user ID if valid.
 * Does NOT revoke the token (that happens separately on use).
 *
 * When the token was generated with device binding enabled, the presented
 * fingerprint must match the stored one. On mismatch, all refresh tokens for
 * the user are revoked and a security alert is emitted.
 */
export async function verifyRefreshToken(
  token: string,
  deviceFingerprint?: string
): Promise<string | null> {
  const tokenHash = createHash("sha256").update(token).digest("hex");

  const result = await query<{
    user_id: string;
    revoked_at: string | null;
    device_fingerprint: string | null;
    bind_to_device: boolean | null;
  }>(
    `SELECT user_id, revoked_at, device_fingerprint, bind_to_device FROM refresh_tokens
     WHERE token_hash = $1 AND expires_at > NOW()`,
    [tokenHash]
  );

  const tokenRecord = result.rows[0];
  if (!tokenRecord || tokenRecord.revoked_at) {
    return null; // Token not found, expired, or revoked
  }

  if (tokenRecord.bind_to_device) {
    const storedFingerprint = tokenRecord.device_fingerprint;
    if (!storedFingerprint || !deviceFingerprint || storedFingerprint !== deviceFingerprint) {
      await revokeAllUserTokens(tokenRecord.user_id);
      emitTokenBindingAlert(tokenRecord.user_id, tokenHash);
      return null;
    }
  }

  return tokenRecord.user_id;
}

/**
 * Revokes a refresh token by marking it as revoked.
 * Called after successfully using a token to issue a new one.
 */
export async function revokeRefreshToken(token: string): Promise<void> {
  const tokenHash = createHash("sha256").update(token).digest("hex");

  await query(
    `UPDATE refresh_tokens SET revoked_at = NOW()
     WHERE token_hash = $1`,
    [tokenHash]
  );
}

/**
 * Revokes all refresh tokens for a user (used on logout).
 */
export async function revokeAllUserTokens(userId: string): Promise<void> {
  await query(
    `UPDATE refresh_tokens SET revoked_at = NOW()
     WHERE user_id = $1 AND revoked_at IS NULL`,
    [userId]
  );
}

/**
 * Cleans up expired refresh tokens from the database.
 * Should be run periodically via a cron job.
 */
export async function cleanupExpiredTokens(): Promise<number> {
  const result = await query<{ count: number }>(
    `DELETE FROM refresh_tokens WHERE expires_at < NOW() RETURNING COUNT(*) as count`
  );

  return result.rows[0]?.count ?? 0;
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
