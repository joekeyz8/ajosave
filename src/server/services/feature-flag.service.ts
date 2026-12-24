import logger from "@/lib/logger";
import { createHash } from "crypto";
import { query } from "@/lib/db";

export interface FeatureFlag {
  key: string;
  enabled: boolean;
  rolloutPercent: number;
  description: string | null;
  updatedBy: string | null;
  updatedAt: string;
  /** Explicit user IDs that always receive the flag when it is enabled. */
  enabledUserIds?: string[];
  /** Explicit user IDs that never receive the flag, even inside the rollout %. */
  disabledUserIds?: string[];
}

export const FLAG_KEY_PATTERN = /^[a-z0-9_.-]+$/;

/** Maximum age of a cached flag before it is re-read from the database. */
export const FLAG_CACHE_TTL_MS = 30_000;

/** Stable 0-99 bucket so a user keeps the same result for a given flag. */
export function rolloutBucket(key: string, userId: string): number {
  return createHash("sha256").update(`${key}:${userId}`).digest().readUInt32BE(0) % 100;
}

export function evaluateFlag(
  flag: Pick<FeatureFlag, "key" | "enabled" | "rolloutPercent"> &
    Partial<Pick<FeatureFlag, "enabledUserIds" | "disabledUserIds">> | undefined,
  userId?: string
): boolean {
  if (!flag || !flag.enabled) return false;
  if (userId) {
    if (flag.disabledUserIds?.includes(userId)) return false;
    if (flag.enabledUserIds?.includes(userId)) return true;
  }
  if (flag.rolloutPercent >= 100) return true;
  if (flag.rolloutPercent <= 0 || !userId) return false;
  return rolloutBucket(flag.key, userId) < flag.rolloutPercent;
}

interface FlagCacheEntry {
  flag: FeatureFlag | undefined;
  expiresAt: number;
}

const flagCache = new Map<string, FlagCacheEntry>();

/** Clears the in-process flag cache so the next read hits the database. */
export function invalidateFeatureFlagCache(key?: string): void {
  if (key === undefined) flagCache.clear();
  else flagCache.delete(key);
}

async function loadFlag(key: string): Promise<FeatureFlag | undefined> {
  const now = Date.now();
  const cached = flagCache.get(key);
  if (cached && cached.expiresAt > now) return cached.flag;

  const { rows } = await query<FeatureFlag>(
    `SELECT key, enabled, rollout_percent AS "rolloutPercent", description,
            updated_by AS "updatedBy", updated_at AS "updatedAt",
            enabled_user_ids AS "enabledUserIds",
            disabled_user_ids AS "disabledUserIds"
     FROM feature_flags WHERE key = $1`,
    [key]
  );
  const flag = rows[0];
  flagCache.set(key, { flag, expiresAt: now + FLAG_CACHE_TTL_MS });
  return flag;
}

export async function listFeatureFlags(): Promise<FeatureFlag[]> {
  const { rows } = await query<FeatureFlag>(
    `SELECT key, enabled, rollout_percent AS "rolloutPercent", description,
            updated_by AS "updatedBy", updated_at AS "updatedAt",
            enabled_user_ids AS "enabledUserIds",
            disabled_user_ids AS "disabledUserIds"
     FROM feature_flags ORDER BY key`
  );
  return rows;
}

/** Fails closed: a missing flag or a database error reads as disabled. */
export async function isFeatureEnabled(key: string, userId?: string): Promise<boolean> {
  try {
    const flag = await loadFlag(key);
    return evaluateFlag(flag, userId);
  } catch {
    return false;
  }
}

export interface FeatureFlagInput {
  key: string;
  enabled: boolean;
  rolloutPercent: number;
  description?: string;
  enabledUserIds?: string[];
  disabledUserIds?: string[];
}

function normalizeUserIds(ids: string[] | undefined): string[] {
  if (!ids) return [];
  return Array.from(new Set(ids.map((id) => id.trim()).filter((id) => id.length > 0)));
}

export async function upsertFeatureFlag(
  input: FeatureFlagInput,
  updatedBy: string
): Promise<FeatureFlag> {
  if (!FLAG_KEY_PATTERN.test(input.key)) throw new Error("Invalid flag key");
  if (!Number.isInteger(input.rolloutPercent) || input.rolloutPercent < 0 || input.rolloutPercent > 100) {
    throw new Error("rolloutPercent must be an integer between 0 and 100");
  }
  const enabledUserIds = normalizeUserIds(input.enabledUserIds);
  const disabledUserIds = normalizeUserIds(input.disabledUserIds);
  const { rows } = await query<FeatureFlag>(
    `INSERT INTO feature_flags
       (key, enabled, rollout_percent, description, updated_by, updated_at,
        enabled_user_ids, disabled_user_ids)
     VALUES ($1, $2, $3, $4, $5, NOW(), $6, $7)
     ON CONFLICT (key) DO UPDATE
       SET enabled = EXCLUDED.enabled,
           rollout_percent = EXCLUDED.rollout_percent,
           description = COALESCE(EXCLUDED.description, feature_flags.description),
           updated_by = EXCLUDED.updated_by,
           updated_at = NOW(),
           enabled_user_ids = EXCLUDED.enabled_user_ids,
           disabled_user_ids = EXCLUDED.disabled_user_ids
     RETURNING
       key, enabled, rollout_percent AS "rolloutPercent", description,
       updated_by AS "updatedBy", updated_at AS "updatedAt",
       enabled_user_ids AS "enabledUserIds",
       disabled_user_ids AS "disabledUserIds"`,
    [
      input.key,
      input.enabled,
      input.rolloutPercent,
      input.description ?? null,
      updatedBy,
      enabledUserIds,
      disabledUserIds,
    ]
  );
  invalidateFeatureFlagCache(input.key);
  return rows[0];
}
