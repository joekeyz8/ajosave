/**
 * Route-specific rate limit policies (#36, #498).
 *
 * Policy resolution: the first matching entry in RATE_LIMIT_POLICIES wins.
 * When nothing matches, DEFAULT_POLICY applies (120 req / 60 s / IP, fail-open).
 *
 * Key design decisions
 * ────────────────────
 * - Auth and payment policies fail CLOSED (failOpen: false) so Redis downtime
 *   does not leave those endpoints completely unguarded.
 * - Public read-only endpoints (health, fx, analytics, docs, og) fail OPEN —
 *   Redis downtime should not cause a health-check outage.
 * - Cron endpoints are excluded from rate limiting (they are protected by a
 *   CRON_SECRET header check in each handler, not by IP rate limiting).
 * - Webhooks get a generous limit (300 req / 60 s) keyed by IP; fail-open so
 *   payment callbacks are never accidentally dropped.
 *
 * Redis data model
 * ────────────────
 * Limiter buckets are stored in Redis under the `rl:` namespace (see
 * `docs/redis-data-model.md` for the full key catalogue, TTLs and ownership):
 *
 *   rl:{policy}:{subject}   e.g. rl:auth-otp:ip:203.0.113.7
 *                                rl:payments:u:usr_123
 *
 * where `{subject}` is `ip:{ip}` or `u:{userId}` (see `rateLimitKey`).
 * These keys are ephemeral and safe to delete manually — the only effect is
 * that the current rate-limit window resets.
 */

export type RateLimitKeyBy = "ip" | "user";

export interface RateLimitPolicy {
  name: string;
  pattern: RegExp;
  methods?: string[];
  limit: number;
  windowMs: number;
  keyBy: RateLimitKeyBy;
  /** When the limiter backend is unavailable: allow (true) or reject (false). */
  failOpen: boolean;
}

export const DEFAULT_POLICY: RateLimitPolicy = {
  name: "default",
  pattern: /.*/,
  limit: 120,
  windowMs: 60_000,
  keyBy: "ip",
  failOpen: true,
};

export const RATE_LIMIT_POLICIES: RateLimitPolicy[] = [
  // ── Authentication ─────────────────────────────────────────────────────────
  // OTP send + verify: strictest limit; fail-closed to prevent brute-force
  {
    name: "auth-otp",
    pattern: /^\/api(\/v1)?\/auth\/(send|verify)-otp$/,
    methods: ["POST"],
    limit: 5,
    windowMs: 15 * 60_000,
    keyBy: "ip",
    failOpen: false,
  },
  // All other auth mutations (refresh, logout, next-auth callbacks)
  {
    name: "auth",
    pattern: /^\/api(\/v1)?\/auth\//,
    methods: ["POST"],
    limit: 20,
    windowMs: 60_000,
    keyBy: "ip",
    failOpen: false,
  },

  // ── Payments & financial mutations ─────────────────────────────────────────
  {
    name: "payments",
    pattern: /^\/api(\/v1)?\/circles\/[^/]+\/(contribute|topup|payout|pay)(\/|$)/,
    methods: ["POST"],
    limit: 10,
    windowMs: 60_000,
    keyBy: "user",
    failOpen: false,
  },

  // ── Exports ────────────────────────────────────────────────────────────────
  {
    name: "exports",
    pattern: /\/export(s)?(\/|$)/,
    limit: 5,
    windowMs: 10 * 60_000,
    keyBy: "user",
    failOpen: false,
  },

  // ── Admin panel ────────────────────────────────────────────────────────────
  {
    name: "admin",
    pattern: /^\/api(\/v1)?\/admin\//,
    limit: 60,
    windowMs: 60_000,
    keyBy: "user",
    failOpen: true,
  },

  // ── Webhooks (Paystack, Termii) ────────────────────────────────────────────
  {
    name: "webhooks",
    pattern: /^\/api(\/v1)?\/webhooks\//,
    limit: 300,
    windowMs: 60_000,
    keyBy: "ip",
    failOpen: true,
  },

  // ── KYC ───────────────────────────────────────────────────────────────────
  {
    name: "kyc",
    pattern: /^\/api(\/v1)?\/kyc\//,
    methods: ["POST"],
    limit: 10,
    windowMs: 60_000,
    keyBy: "user",
    failOpen: false,
  },

  // ── Support tickets ────────────────────────────────────────────────────────
  {
    name: "support",
    pattern: /^\/api(\/v1)?\/support(\/|$)/,
    methods: ["POST"],
    limit: 10,
    windowMs: 60_000,
    keyBy: "user",
    failOpen: true,
  },

  // ── Sessions management ────────────────────────────────────────────────────
  {
    name: "sessions",
    pattern: /^\/api(\/v1)?\/sessions(\/|$)/,
    limit: 30,
    windowMs: 60_000,
    keyBy: "user",
    failOpen: true,
  },

  // ── Circle mutations (join, leave, invite, shuffle, cancel, waitlist) ──────
  {
    name: "circle-mutations",
    pattern: /^\/api(\/v1)?\/circles\/[^/]+\/(join|leave|invite|shuffle|cancel|pause|resume|sync-payout-order|pending-requests|members|early-exit|disputes)(\/|$)/,
    methods: ["POST", "DELETE", "PATCH"],
    limit: 20,
    windowMs: 60_000,
    keyBy: "user",
    failOpen: true,
  },

  // ── Circle browse (public GET — scraping protection) ──────────────────────
  {
    name: "circles-browse",
    pattern: /^\/api(\/v1)?\/circles(\/[^/]+)?\/?$/,
    methods: ["GET"],
    limit: 60,
    windowMs: 60_000,
    keyBy: "ip",
    failOpen: true,
  },

  // ── Reputation ────────────────────────────────────────────────────────────
  {
    name: "reputation",
    pattern: /^\/api(\/v1)?\/users\/[^/]+\/reputation$/,
    limit: 30,
    windowMs: 60_000,
    keyBy: "ip",
    failOpen: true,
  },

  // ── Profile / user data ────────────────────────────────────────────────────
  {
    name: "profile",
    pattern: /^\/api(\/v1)?\/(profile|users\/me)(\/|$)/,
    limit: 60,
    windowMs: 60_000,
    keyBy: "user",
    failOpen: true,
  },

  // ── FX rate feed (public, cached) ─────────────────────────────────────────
  {
    name: "fx",
    pattern: /^\/api(\/v1)?\/fx\//,
    methods: ["GET"],
    limit: 60,
    windowMs: 60_000,
    keyBy: "ip",
    failOpen: true,
  },

  // ── Stellar balance / fee (authenticated, calls Horizon) ──────────────────
  {
    name: "stellar",
    pattern: /^\/api(\/v1)?\/stellar\//,
    limit: 30,
    windowMs: 60_000,
    keyBy: "ip",
    failOpen: true,
  },

  // ── Analytics (public platform stats) ────────────────────────────────────
  {
    name: "analytics",
    pattern: /^\/api(\/v1)?\/analytics(\/|$)/,
    methods: ["GET"],
    limit: 30,
    windowMs: 60_000,
    keyBy: "ip",
    failOpen: true,
  },

  // ── OG image generation ───────────────────────────────────────────────────
  {
    name: "og",
    pattern: /^\/api(\/v1)?\/og\//,
    methods: ["GET"],
    limit: 30,
    windowMs: 60_000,
    keyBy: "ip",
    failOpen: true,
  },

  // ── API docs (Swagger UI + spec) ──────────────────────────────────────────
  {
    name: "docs",
    pattern: /^\/api(\/v1)?\/docs(\/|$)/,
    methods: ["GET"],
    limit: 30,
    windowMs: 60_000,
    keyBy: "ip",
    failOpen: true,
  },

  // ── Health checks ─────────────────────────────────────────────────────────
  // Generous limit — monitoring systems poll frequently; fail-open so a Redis
  // outage does not block the very endpoint used to detect it.
  {
    name: "health",
    pattern: /^\/api(\/v1)?\/health(\/|$)/,
    methods: ["GET"],
    limit: 120,
    windowMs: 60_000,
    keyBy: "ip",
    failOpen: true,
  },

  // ── Referral / invite ─────────────────────────────────────────────────────
  {
    name: "referral",
    pattern: /^\/api(\/v1)?\/(referral|invite)(\/|$)/,
    limit: 20,
    windowMs: 60_000,
    keyBy: "ip",
    failOpen: true,
  },

  // ── User preferences (SMS, reminder, analytics-consent) ───────────────────
  {
    name: "user-prefs",
    pattern: /^\/api(\/v1)?\/user\//,
    limit: 30,
    windowMs: 60_000,
    keyBy: "user",
    failOpen: true,
  },
];

export function resolveRateLimitPolicy(
  method: string,
  pathname: string,
  policies: RateLimitPolicy[] = RATE_LIMIT_POLICIES
): RateLimitPolicy {
  const m = method.toUpperCase();
  const path = pathname.length > 1 ? pathname.replace(/\/+$/, "") : pathname;
  return (
    policies.find((p) => p.pattern.test(path) && (!p.methods || p.methods.includes(m))) ??
    DEFAULT_POLICY
  );
}

/**
 * Build the limiter bucket key; falls back to IP when a user-keyed policy has no user.
 *
 * Format: `rl:{policy}:{subject}` — documented in `docs/redis-data-model.md`.
 */
export function rateLimitKey(policy: RateLimitPolicy, ip: string, userId?: string | null): string {
  const subject = policy.keyBy === "user" && userId ? `u:${userId}` : `ip:${ip || "unknown"}`;
  return `rl:${policy.name}:${subject}`;
}

export interface RateLimitDecision {
  allowed: boolean;
  /** True when the decision was produced by the Redis-unavailable fallback. */
  degraded: boolean;
  policy: string;
  reason?: string;
}

export type RateLimitAlertSink = (alert: {
  event: "rate_limit_backend_unavailable";
  policy: string;
  failOpen: boolean;
  error: string;
}) => void;

const defaultAlertSink: RateLimitAlertSink = (alert) => {
  console.error("[rate-limit] Redis unavailable — applying fallback policy", alert);
};

/**
 * Fallback decision used when the Redis limiter backend cannot be reached.
 *
 * - Fail-open policies (failOpen: true) allow the request through and emit an
 *   alert so operators can see the degraded state.
 * - Fail-closed policies (failOpen: false, e.g. auth/payments) reject the
 *   request and emit the same alert.
 *
 * Exposed so chaos tests can assert both the alert and the allow-all/block
 * behaviour without needing a live Redis connection.
 */
export function resolveRateLimitBackendFailure(
  policy: RateLimitPolicy,
  error: unknown,
  alertSink: RateLimitAlertSink = defaultAlertSink
): RateLimitDecision {
  const message = error instanceof Error ? error.message : String(error);
  alertSink({
    event: "rate_limit_backend_unavailable",
    policy: policy.name,
    failOpen: policy.failOpen,
    error: message,
  });
  return {
    allowed: policy.failOpen,
    degraded: true,
    policy: policy.name,
    reason: policy.failOpen
      ? "redis_unavailable_fail_open"
      : "redis_unavailable_fail_closed",
  };
}
