/**
 * Query performance monitoring — Issue #45
 *
 * Records per-statement latency in memory and logs slow queries.
 * SQL is normalised (literals stripped, whitespace collapsed) so parameter
 * values — which may contain PII or financial data — are never logged.
 *
 * Env:
 *   DB_SLOW_QUERY_MS — threshold for slow-query warnings (default 500)
 */
import logger from "./logger";

const MAX_TRACKED = 500;

export interface QueryStat {
  sql: string;
  count: number;
  errors: number;
  totalMs: number;
  maxMs: number;
  slowCount: number;
}

const stats = new Map<string, QueryStat>();

export function slowQueryThresholdMs(): number {
  const v = Number(process.env.DB_SLOW_QUERY_MS);
  return Number.isFinite(v) && v > 0 ? v : 500;
}

export function normalizeSql(text: string): string {
  return text
    .replace(/'(?:[^']|'')*'/g, "?")
    .replace(/\b\d+(\.\d+)?\b/g, "?")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 200);
}

export function recordQuery(text: string, durationMs: number, failed = false): void {
  const sql = normalizeSql(text);
  let s = stats.get(sql);
  if (!s) {
    if (stats.size >= MAX_TRACKED) return; // bound memory under unbounded query shapes
    s = { sql, count: 0, errors: 0, totalMs: 0, maxMs: 0, slowCount: 0 };
    stats.set(sql, s);
  }
  s.count++;
  s.totalMs += durationMs;
  s.maxMs = Math.max(s.maxMs, durationMs);
  if (failed) s.errors++;
  if (durationMs >= slowQueryThresholdMs()) {
    s.slowCount++;
    logger.warn({ sql, durationMs, failed }, "[db] slow query");
  }
}

/** Top-N statements by total time, with average latency. */
export function getQueryStats(limit = 20) {
  return [...stats.values()]
    .sort((a, b) => b.totalMs - a.totalMs)
    .slice(0, Math.max(1, limit))
    .map((s) => ({ ...s, avgMs: s.count ? s.totalMs / s.count : 0 }));
}

export function resetQueryStats(): void {
  stats.clear();
}

export interface QueryLatency {
  sql: string;
  count: number;
  errors: number;
  totalMs: number;
  maxMs: number;
  avgMs: number;
  slowCount: number;
}

/**
 * Look up recorded latency for a specific statement (matched by normalized SQL).
 * Returns null when the statement has not been recorded.
 */
export function getQueryLatency(text: string): QueryLatency | null {
  const s = stats.get(normalizeSql(text));
  if (!s) return null;
  return { ...s, avgMs: s.count ? s.totalMs / s.count : 0 };
}

/**
 * Assert that a recorded statement's latency stays within a threshold.
 * Throws when the statement was never recorded, or when its max (and
 * optionally average) latency exceeds the given budget.
 */
export function assertQueryLatency(
  text: string,
  maxMs: number,
  options: { maxAvgMs?: number } = {},
): QueryLatency {
  const latency = getQueryLatency(text);
  if (!latency) {
    throw new Error(`No query metrics recorded for: ${normalizeSql(text)}`);
  }
  if (latency.maxMs > maxMs) {
    throw new Error(
      `Query exceeded latency budget: max ${latency.maxMs.toFixed(2)}ms > ${maxMs}ms (${latency.sql})`,
    );
  }
  if (options.maxAvgMs !== undefined && latency.avgMs > options.maxAvgMs) {
    throw new Error(
      `Query exceeded average latency budget: avg ${latency.avgMs.toFixed(2)}ms > ${options.maxAvgMs}ms (${latency.sql})`,
    );
  }
  return latency;
}
