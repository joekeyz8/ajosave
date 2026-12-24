// ─── User ─────────────────────────────────────────────────────────────────────
export type ThemePreference = "light" | "dark" | "system";

export interface User {
  id: string;
  phone: string;
  displayName: string;
  email?: string;
  stellarPublicKey?: string;
  reputationScore: number; // 0–100, built from on-time contributions
  themePreference?: ThemePreference; // defaults to "system" when unset
  createdAt: Date;
  /** Whether TOTP two-factor authentication is enabled for this account. */
  totpEnabled?: boolean;
  /** Encrypted TOTP shared secret (never returned to clients). */
  totpSecretEncrypted?: string;
  /** Hashed one-time recovery codes (never returned to clients). */
  recoveryCodes?: string[];
}

// ─── Two-factor authentication (TOTP) ─────────────────────────────────────────

/** Response returned when starting TOTP enrollment. */
export interface TotpEnrollmentResponse {
  /** Base32-encoded TOTP shared secret for manual entry. */
  secret: string;
  /** otpauth:// URI compatible with authenticator apps. */
  otpauthUri: string;
  /** Data URL (or raw SVG) of the QR code encoding the otpauth URI. */
  qrCode: string;
  /** One-time recovery codes, shown to the user exactly once. */
  recoveryCodes: string[];
}

/** Response returned when a login requires a second factor. */
export interface SecondFactorChallengeResponse {
  /** Indicates the first factor (phone OTP) succeeded and a TOTP code is required. */
  requiresTotp: true;
  /** Opaque challenge token to submit alongside the TOTP code. */
  challengeToken: string;
  /** Seconds until the challenge token expires. */
  expiresIn: number;
}

/** Request payload for verifying a TOTP code (login or disable). */
export interface TotpVerifyRequest {
  code: string;
  challengeToken?: string;
}

/** Response returned after successfully verifying a TOTP code. */
export interface TotpVerifyResponse {
  verified: boolean;
  /** Remaining unused recovery codes (only returned on enrollment). */
  recoveryCodesRemaining?: number;
}

// ─── Circle ───────────────────────────────────────────────────────────────────
export type CircleStatus = "open" | "active" | "completed" | "cancelled";
export type CycleFrequency = "weekly" | "biweekly" | "monthly";

export interface Circle {
  id: string;
  name: string;
  creatorId: string;
  contributionUsdc: string; // per-member per-cycle amount
  contributionNgn: number;
  maxMembers: number;
  cycleFrequency: CycleFrequency;
  status: CircleStatus;
  contractId?: string; // deployed Soroban circle contract
  currentCycle: number; // 1-indexed
  nextPayoutAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

// ─── Membership ───────────────────────────────────────────────────────────────
export type MemberStatus = "pending" | "active" | "defaulted" | "completed";

export interface Member {
  id: string;
  circleId: string;
  userId: string;
  displayName?: string;
  position: number; // payout order (1 = first to receive)
  status: MemberStatus;
  hasReceivedPayout: boolean;
  contributionStreak?: number; // consecutive on-time contribution cycles
  joinedAt: Date;
}

// ─── Contribution ─────────────────────────────────────────────────────────────
export type ContributionStatus = "pending" | "confirmed" | "missed";

export interface Contribution {
  id: string;
  circleId: string;
  memberId: string;
  cycleNumber: number;
  amountUsdc: string;
  status: ContributionStatus;
  txHash?: string;
  createdAt: Date;
}

// ─── Payout ───────────────────────────────────────────────────────────────────
export interface Payout {
  id: string;
  circleId: string;
  recipientMemberId: string;
  cycleNumber: number;
  amountUsdc: string;
  txHash: string;
  paidAt: Date;
}

// ─── Chat ─────────────────────────────────────────────────────────────────────

/** Allowed emoji reactions (at minimum the 4 required by issue #211). */
export const ALLOWED_REACTIONS = ["👍", "❤️", "😂", "🙏"] as const;
export type ReactionEmoji = (typeof ALLOWED_REACTIONS)[number];

export interface MessageReaction {
  id: string;
  messageId: string;
  userId: string;
  emoji: ReactionEmoji;
  createdAt: Date;
}

/** Aggregated reaction count for one emoji on a message. */
export interface ReactionCount {
  emoji: ReactionEmoji;
  count: number;
  /** Whether the currently-authenticated user has reacted with this emoji. */
  reacted: boolean;
}

export interface CircleMessage {
  id: string;
  circleId: string;
  userId: string;
  displayName: string;
  content: string;
  createdAt: Date;
  /** null = top-level message; set = a reply inside a thread */
  parentMessageId?: string | null;
  /** Aggregated reaction counts for this message (populated by API). */
  reactions?: ReactionCount[];
  /** Number of direct replies to this message (populated by API). */
  replyCount?: number;
}

// ─── Circle discovery filters ─────────────────────────────────────────────────

/**
 * Filter parameters accepted by GET /api/v1/circles.
 *
 * All fields are optional — omitting a field means "no constraint".
 * - `status`            Filter by circle lifecycle status.
 * - `frequency`         Filter by contribution cycle frequency.
 * - `minAmount`         Minimum contributionNgn (inclusive).
 * - `maxAmount`         Maximum contributionNgn (inclusive).
 * - `maxMembers`        Exact maximum-member count (e.g. show only 5-person circles).
 * - `search`            Case-insensitive substring match against circle name.
 */
export interface CircleFilters {
  status?: CircleStatus;
  frequency?: CycleFrequency;
  minAmount?: number;
  maxAmount?: number;
  maxMembers?: number;
  search?: string;
}

// ─── Validation ───────────────────────────────────────────────────────────────
import { z } from "zod";

export const themePreferenceSchema = z.enum(["light", "dark", "system"]);

// ─── API ──────────────────────────────────────────────────────────────────────
export interface ApiSuccess<T> {
  success: true;
  data: T;
}
export interface ApiError {
  success: false;
  error: string;
  code?: string;
}
export type ApiResponse<T> = ApiSuccess<T> | ApiError;
