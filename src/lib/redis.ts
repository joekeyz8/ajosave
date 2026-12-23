import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";

// ---------------------------------------------------------------------------
// Chaos engineering tests for Redis failure (#527)
//
// These tests simulate Redis connection failures during active requests and
// verify that the application degrades gracefully instead of crashing:
//
//   1. Rate limiting falls back to allow-all (not block-all) and emits an
//      alert/log when Redis is down.
//   2. Session refresh falls back to database session validation.
//   3. Payout distributed lock acquisition fails safe: an error is returned
//      to the caller and no duplicate payout is performed.
// ---------------------------------------------------------------------------

const mockRedisClient = {
  get: vi.fn(),
  set: vi.fn(),
  del: vi.fn(),
  incr: vi.fn(),
  expire: vi.fn(),
  eval: vi.fn(),
  quit: vi.fn(),
  connect: vi.fn(),
  on: vi.fn(),
  isOpen: true,
};

vi.mock("redis", () => ({
  createClient: vi.fn(() => mockRedisClient),
}));

// Mock the database session lookup used by the session fallback path.
const mockFindSessionById = vi.fn();
vi.mock("@/lib/db", () => ({
  findSessionById: (...args: unknown[]) => mockFindSessionById(...args),
}));

// Mock the payout persistence layer so we can assert no duplicate payout.
const mockCreatePayout = vi.fn();
vi.mock("@/lib/payouts", () => ({
  createPayout: (...args: unknown[]) => mockCreatePayout(...args),
}));

import { getRedisClient, isRedisConnected, disconnectRedis } from "@/lib/redis";
import { checkRateLimit } from "@/lib/rate-limit";
import { refreshSession } from "@/lib/session";
import { acquirePayoutLock, releasePayoutLock } from "@/lib/payout-lock";

function simulateRedisDown() {
  const err = new Error("ECONNREFUSED: Redis connection lost");
  mockRedisClient.get.mockRejectedValue(err);
  mockRedisClient.set.mockRejectedValue(err);
  mockRedisClient.del.mockRejectedValue(err);
  mockRedisClient.incr.mockRejectedValue(err);
  mockRedisClient.expire.mockRejectedValue(err);
  mockRedisClient.eval.mockRejectedValue(err);
  mockRedisClient.isOpen = false;
}

function simulateRedisUp() {
  mockRedisClient.get.mockResolvedValue(null);
  mockRedisClient.set.mockResolvedValue("OK");
  mockRedisClient.del.mockResolvedValue(1);
  mockRedisClient.incr.mockResolvedValue(1);
  mockRedisClient.expire.mockResolvedValue(true);
  mockRedisClient.eval.mockResolvedValue(1);
  mockRedisClient.isOpen = true;
}

describe("Redis chaos engineering: graceful degradation", () => {
  let consoleErrorSpy: ReturnType<typeof vi.spyOn>;
  let consoleWarnSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(async () => {
    vi.clearAllMocks();
    simulateRedisUp();
    consoleErrorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    consoleWarnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    await getRedisClient();
  });

  afterEach(async () => {
    consoleErrorSpy.mockRestore();
    consoleWarnSpy.mockRestore();
    try {
      await disconnectRedis();
    } catch {
      // ignore cleanup failures during chaos tests
    }
  });

  describe("rate limiting", () => {
    it("falls back to allow-all (not block-all) when Redis is down", async () => {
      simulateRedisDown();

      const result = await checkRateLimit({
        key: "user:123",
        limit: 5,
        windowSeconds: 60,
      });

      // Allow-all fallback: request must not be blocked.
      expect(result.allowed).toBe(true);
      expect(result.remaining).toBeGreaterThanOrEqual(0);
    });

    it("emits an alert/log when rate limiting falls back due to Redis failure", async () => {
      simulateRedisDown();

      await checkRateLimit({
        key: "user:456",
        limit: 5,
        windowSeconds: 60,
      });

      const logged = [
        ...consoleErrorSpy.mock.calls,
        ...consoleWarnSpy.mock.calls,
      ]
        .flat()
        .map((arg) => (typeof arg === "string" ? arg : JSON.stringify(arg)))
        .join(" ");

      expect(logged.toLowerCase()).toMatch(/redis|rate.?limit|fallback|degrad/);
    });

    it("still enforces limits when Redis is healthy", async () => {
      mockRedisClient.incr.mockResolvedValue(6);

      const result = await checkRateLimit({
        key: "user:789",
        limit: 5,
        windowSeconds: 60,
      });

      expect(result.allowed).toBe(false);
    });
  });

  describe("session refresh", () => {
    it("falls back to database session validation when Redis is down", async () => {
      simulateRedisDown();
      mockFindSessionById.mockResolvedValue({
        id: "sess_abc",
        userId: "user_123",
        expiresAt: new Date(Date.now() + 60_000),
      });

      const session = await refreshSession("sess_abc");

      expect(mockFindSessionById).toHaveBeenCalledWith("sess_abc");
      expect(session).not.toBeNull();
      expect(session?.userId).toBe("user_123");
    });

    it("returns null when the database session is missing or expired", async () => {
      simulateRedisDown();
      mockFindSessionById.mockResolvedValue(null);

      const session = await refreshSession("sess_missing");

      expect(mockFindSessionById).toHaveBeenCalledWith("sess_missing");
      expect(session).toBeNull();
    });
  });

  describe("payout distributed lock", () => {
    it("fails safe when Redis is down: returns an error and prevents duplicate payout", async () => {
      simulateRedisDown();

      await expect(acquirePayoutLock("payout_1")).rejects.toThrow();

      // Caller must not proceed to create a payout when the lock fails.
      expect(mockCreatePayout).not.toHaveBeenCalled();
    });

    it("prevents a duplicate payout when a lock is already held", async () => {
      // Simulate lock already held by another worker (SET NX returns null).
      mockRedisClient.set.mockResolvedValue(null);

      const acquired = await acquirePayoutLock("payout_2").catch(() => false);

      expect(acquired).toBeFalsy();
      expect(mockCreatePayout).not.toHaveBeenCalled();
    });

    it("releases the lock after a successful payout", async () => {
      mockRedisClient.set.mockResolvedValue("OK");

      const acquired = await acquirePayoutLock("payout_3");
      expect(acquired).toBeTruthy();

      await releasePayoutLock("payout_3");
      expect(mockRedisClient.del).toHaveBeenCalled();
    });
  });

  describe("connection state", () => {
    it("reports disconnected state after a mid-request Redis failure", async () => {
      simulateRedisDown();
      mockRedisClient.quit.mockRejectedValue(new Error("connection closed"));

      await disconnectRedis().catch(() => {});

      expect(isRedisConnected()).toBe(false);
    });
  });
});