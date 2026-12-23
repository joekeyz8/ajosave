import "@testing-library/jest-dom";
import { TextEncoder, TextDecoder } from "util";

global.TextEncoder = TextEncoder;
global.TextDecoder = TextDecoder;

// ---------------------------------------------------------------------------
// Global test environment defaults (chaos + performance tests)
// ---------------------------------------------------------------------------
// Provide safe defaults so tests that touch Redis/DB configuration do not
// fail on missing env vars. Real values (when present) are preserved.
process.env.NODE_ENV = process.env.NODE_ENV || "test";
process.env.REDIS_URL = process.env.REDIS_URL || "redis://127.0.0.1:6379";
process.env.DATABASE_URL =
  process.env.DATABASE_URL || "postgresql://test:test@127.0.0.1:5432/test";
process.env.SENTRY_DSN = process.env.SENTRY_DSN || "";
process.env.LOG_LEVEL = process.env.LOG_LEVEL || "silent";

// ---------------------------------------------------------------------------
// Sentry mock (avoid real network calls / noise during tests)
// ---------------------------------------------------------------------------
jest.mock("@sentry/nextjs", () => {
  const sentry = {
    captureException: jest.fn(),
    captureMessage: jest.fn(),
    captureEvent: jest.fn(),
    addBreadcrumb: jest.fn(),
    setUser: jest.fn(),
    setTag: jest.fn(),
    setContext: jest.fn(),
    setExtra: jest.fn(),
    configureScope: jest.fn((cb?: (scope: unknown) => void) => {
      if (typeof cb === "function") {
        cb({
          setTag: jest.fn(),
          setContext: jest.fn(),
          setExtra: jest.fn(),
          setUser: jest.fn(),
        });
      }
    }),
    withScope: jest.fn((cb?: (scope: unknown) => void) => {
      if (typeof cb === "function") {
        cb({
          setTag: jest.fn(),
          setContext: jest.fn(),
          setExtra: jest.fn(),
          setUser: jest.fn(),
        });
      }
    }),
    startTransaction: jest.fn(() => ({
      finish: jest.fn(),
      setStatus: jest.fn(),
      setData: jest.fn(),
      setTag: jest.fn(),
    })),
    init: jest.fn(),
    flush: jest.fn(() => Promise.resolve(true)),
    close: jest.fn(() => Promise.resolve(true)),
    getCurrentHub: jest.fn(() => ({
      getClient: jest.fn(),
      captureException: jest.fn(),
      captureMessage: jest.fn(),
    })),
    Hub: jest.fn(),
    Scope: jest.fn(),
    Severity: {
      Fatal: "fatal",
      Error: "error",
      Warning: "warning",
      Log: "log",
      Info: "info",
      Debug: "debug",
      Critical: "critical",
    },
  };
  return { __esModule: true, ...sentry, default: sentry };
});

// ---------------------------------------------------------------------------
// Cleanup hooks for Redis / DB connections opened by chaos & perf tests
// ---------------------------------------------------------------------------
// Tests can register teardown callbacks via `registerTestCleanup(fn)`.
// They are executed after each test file finishes (afterAll) and after each
// test (afterEach) to prevent leaked handles / open connections.
type CleanupFn = () => void | Promise<void>;

const globalAny = globalThis as unknown as {
  __TEST_CLEANUPS__?: Set<CleanupFn>;
  registerTestCleanup?: (fn: CleanupFn) => void;
};

if (!globalAny.__TEST_CLEANUPS__) {
  globalAny.__TEST_CLEANUPS__ = new Set<CleanupFn>();
}

globalAny.registerTestCleanup = (fn: CleanupFn) => {
  globalAny.__TEST_CLEANUPS__!.add(fn);
};

async function runCleanups(): Promise<void> {
  const cleanups = globalAny.__TEST_CLEANUPS__;
  if (!cleanups || cleanups.size === 0) return;
  const fns = Array.from(cleanups);
  cleanups.clear();
  for (const fn of fns) {
    try {
      await fn();
    } catch (err) {
      // Cleanup failures should not mask test results.
      // eslint-disable-next-line no-console
      console.warn("[jest.setup] cleanup failed:", err);
    }
  }
}

afterEach(async () => {
  await runCleanups();
});

afterAll(async () => {
  await runCleanups();
});

// ---------------------------------------------------------------------------
// Silence noisy Redis connection errors during chaos tests
// ---------------------------------------------------------------------------
// Chaos tests intentionally break Redis connectivity; unhandled 'error'
// events on ioredis clients would otherwise crash the test process.
const originalConsoleError = console.error;
beforeAll(() => {
  console.error = (...args: unknown[]) => {
    const first = args[0];
    const msg =
      typeof first === "string"
        ? first
        : first instanceof Error
          ? first.message
          : "";
    if (
      /ECONNREFUSED|Connection is closed|Redis connection|ioredis/i.test(msg)
    ) {
      return;
    }
    originalConsoleError(...args);
  };
});

afterAll(() => {
  console.error = originalConsoleError;
});