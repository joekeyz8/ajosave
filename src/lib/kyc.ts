/**
 * KYC integration — Issue #129
 *
 * Thin wrapper around the Smile Identity Web API v2.
 * Flow:
 *   1. Client calls POST /api/v1/kyc/verify  → server calls initiateKyc()
 *      → returns a Smile Identity web-token the client uses to open the widget.
 *   2. Smile Identity calls POST /api/v1/kyc/webhook with the result.
 *   3. handleKycWebhook() verifies the HMAC signature and upserts kyc_status.
 *
 * Required env vars:
 *   SMILE_PARTNER_ID    — your Smile Identity partner ID
 *   SMILE_API_KEY       — Smile Identity API key (used for HMAC verification)
 *   SMILE_CALLBACK_URL  — full URL to /api/v1/kyc/webhook
 */
import { createHmac } from "crypto";
import { query } from "./db";
import { outboundPolicy, safeFetch } from "./ssrf";

const BASE_URL = "https://testapi.smileidentity.com/v1";
const KYC_POLICY = outboundPolicy({ allowedHosts: ["testapi.smileidentity.com"] });

export type KycStatus = "none" | "pending" | "approved" | "rejected";

/** Initiate a KYC session; returns the web-token for the Smile Identity widget. */
export async function initiateKyc(userId: string): Promise<{ token: string }> {
  const partnerId = requireEnv("SMILE_PARTNER_ID");
  const apiKey = requireEnv("SMILE_API_KEY");
  const callbackUrl = requireEnv("SMILE_CALLBACK_URL");

  const res = await safeFetch(`${BASE_URL}/token`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      partner_id: partnerId,
      api_key: apiKey,
      callback_url: callbackUrl,
      user_id: userId,
      product: "ekyc_smartselfie",
    }),
  }, KYC_POLICY);

  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Smile Identity token request failed: ${text}`);
  }

  const data = (await res.json()) as { token: string };

  // Mark user as pending
  await query(
    "UPDATE users SET kyc_status = 'pending', kyc_submitted_at = NOW() WHERE id = $1 AND kyc_status <> 'approved'",
    [userId]
  );

  return { token: data.token };
}

export interface SmileWebhookPayload {
  ResultCode: string;       // "1012" = Approved, "1020" = Rejected, etc.
  PartnerParams: { user_id: string };
  signature: string;
  timestamp: string;
  /** Human-readable rejection reason supplied by Smile Identity (optional). */
  ResultText?: string;
  /** Optional structured rejection details. */
  ResultDetail?: { reason?: string; message?: string };
}

/** Numeric KYC tier used by the UI: 0 = unverified, 1 = basic, 2 = full. */
export type KycTier = 0 | 1 | 2;

/** Map a stored tier string (or number) to the 0/1/2 display tier. */
export function toKycTier(tier: string | number | null | undefined): KycTier {
  if (tier === 2 || tier === "2" || tier === "full") return 2;
  if (tier === 1 || tier === "1" || tier === "basic") return 1;
  return 0;
}

/** Map a display tier back to the stored tier string. */
export function fromKycTier(tier: KycTier): "unverified" | "basic" | "full" {
  if (tier === 2) return "full";
  if (tier === 1) return "basic";
  return "unverified";
}

export interface KycProfile {
  status: KycStatus;
  tier: KycTier;
  submittedAt: string | null;
  verifiedAt: string | null;
  rejectionReason: string | null;
}

/**
 * Verify the Smile Identity HMAC signature and update kyc_status.
 * Returns the resolved status so the route can respond accordingly.
 */
export async function handleKycWebhook(
  payload: SmileWebhookPayload
): Promise<{ userId: string; status: KycStatus }> {
  const apiKey = requireEnv("SMILE_API_KEY");
  const partnerId = requireEnv("SMILE_PARTNER_ID");

  // Smile Identity signature: HMAC-SHA256 of "timestamp:partner_id"
  const expected = createHmac("sha256", apiKey)
    .update(`${payload.timestamp}:${partnerId}`)
    .digest("base64");

  if (expected !== payload.signature) {
    throw new Error("Invalid Smile Identity webhook signature");
  }

  const userId = payload.PartnerParams.user_id;
  // ResultCode "1012" = Approved; anything else is treated as rejected
  const status: KycStatus = payload.ResultCode === "1012" ? "approved" : "rejected";

  // Derive tier from status (Issue #223):
  // approved → full (2), rejected → unverified (0), pending is set on initiation
  const tier = status === "approved" ? "full" : "unverified";

  // Persist the rejection reason so the UI can show it with resubmission instructions.
  const rejectionReason =
    status === "rejected"
      ? (payload.ResultDetail?.reason ??
          payload.ResultDetail?.message ??
          payload.ResultText ??
          "Verification was not successful. Please review your documents and try again.")
      : null;

  await query(
    `UPDATE users
     SET kyc_status = $1,
         kyc_tier = $2,
         kyc_verified_at = CASE WHEN $1 = 'approved' THEN NOW() ELSE NULL END,
         kyc_rejection_reason = $4
     WHERE id = $3`,
    [status, tier, userId, rejectionReason]
  );

  return { userId, status };
}

/** Returns the current KYC status for a user. */
export async function getKycStatus(userId: string): Promise<KycStatus> {
  const { rows } = await query<{ kyc_status: KycStatus }>(
    "SELECT kyc_status FROM users WHERE id = $1",
    [userId]
  );
  return rows[0]?.kyc_status ?? "none";
}

/** True if the user has approved KYC. */
export async function isKycVerified(userId: string): Promise<boolean> {
  return (await getKycStatus(userId)) === "approved";
}

/** Returns the full KYC profile used by the settings UI. */
export async function getKycProfile(userId: string): Promise<KycProfile> {
  const { rows } = await query<{
    kyc_status: KycStatus | null;
    kyc_tier: string | number | null;
    kyc_submitted_at: Date | string | null;
    kyc_verified_at: Date | string | null;
    kyc_rejection_reason: string | null;
  }>(
    `SELECT kyc_status, kyc_tier, kyc_submitted_at, kyc_verified_at, kyc_rejection_reason
     FROM users WHERE id = $1`,
    [userId]
  );

  const row = rows[0];
  if (!row) {
    return {
      status: "none",
      tier: 0,
      submittedAt: null,
      verifiedAt: null,
      rejectionReason: null,
    };
  }

  const status: KycStatus = row.kyc_status ?? "none";
  const toIso = (v: Date | string | null): string | null =>
    v == null ? null : v instanceof Date ? v.toISOString() : v;

  return {
    status,
    tier: toKycTier(row.kyc_tier),
    submittedAt: toIso(row.kyc_submitted_at),
    verifiedAt: toIso(row.kyc_verified_at),
    rejectionReason: status === "rejected" ? row.kyc_rejection_reason ?? null : null,
  };
}

function requireEnv(name: string): string {
  const val = process.env[name];
  if (!val) throw new Error(`Missing required env var: ${name}`);
  return val;
}
