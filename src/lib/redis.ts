import { createClient } from "redis";

let client: ReturnType<typeof createClient> | null = null;
let isConnected = false;

/**
 * Central registry of Redis key prefixes.
 *
 * Keep this in sync with `docs/redis-data-model.md`. Every key written to or
 * read from Redis should be built through one of the helpers below so that the
 * documented naming convention and the code cannot drift apart.
 */
export const REDIS_KEY_PREFIXES = {
  /** Rate limiting counters: `rl:{ip}:{endpoint}` */
  rateLimit: "rl",
  /** Distributed locks: `lock:{resource}:{id}` (e.g. `lock:payout:{circleId}`) */
  lock: "lock",
  /** Revoked session identifiers: `session:revoked:{sessionId}` */
  sessionRevoked: "session:revoked",
  /** Circuit breaker state: `cb:{service}` */
  circuitBreaker: "cb",
} as const;

export type RedisKeyPrefix =
  (typeof REDIS_KEY_PREFIXES)[keyof typeof REDIS_KEY_PREFIXES];

/**
 * Build a rate limiting key: `rl:{ip}:{endpoint}`.
 */
export function rateLimitKey(ip: string, endpoint: string): string {
  return `${REDIS_KEY_PREFIXES.rateLimit}:${ip}:${endpoint}`;
}

/**
 * Build a distributed lock key: `lock:{resource}:{id}`.
 * Example: `payoutLockKey(circleId)` -> `lock:payout:{circleId}`.
 */
export function payoutLockKey(circleId: string): string {
  return `${REDIS_KEY_PREFIXES.lock}:payout:${circleId}`;
}

/**
 * Build a generic distributed lock key: `lock:{resource}:{id}`.
 */
export function lockKey(resource: string, id: string): string {
  return `${REDIS_KEY_PREFIXES.lock}:${resource}:${id}`;
}

/**
 * Build a revoked-session key: `session:revoked:{sessionId}`.
 */
export function sessionRevokedKey(sessionId: string): string {
  return `${REDIS_KEY_PREFIXES.sessionRevoked}:${sessionId}`;
}

/**
 * Build a circuit breaker state key: `cb:{service}`.
 */
export function circuitBreakerKey(service: string): string {
  return `${REDIS_KEY_PREFIXES.circuitBreaker}:${service}`;
}

/**
 * Get or create the Redis client.
 * Connects lazily on first call.
 */
export async function getRedisClient() {
  if (!client) {
    const redisUrl = process.env.REDIS_URL || "redis://localhost:6379";
    client = createClient({ url: redisUrl });

    client.on("error", (err) => {
      console.error("[redis] Client error:", err);
    });

    try {
      await client.connect();
      isConnected = true;
      console.info("[redis] Connected to Redis");
    } catch (err) {
      console.error("[redis] Failed to connect:", err);
      isConnected = false;
      throw err;
    }
  }

  return client;
}

/**
 * Check if Redis is currently connected and healthy.
 */
export function isRedisConnected(): boolean {
  return isConnected;
}

/**
 * Disconnect the Redis client (useful for cleanup).
 */
export async function disconnectRedis() {
  if (client) {
    await client.quit();
    client = null;
    isConnected = false;
    console.info("[redis] Disconnected");
  }
}