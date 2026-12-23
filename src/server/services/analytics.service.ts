import logger from "@/lib/logger";
import { query } from "@/lib/db";

export interface DailyAnalyticsRow {
  date: string;
  total_saved: string;
  active_circles: number;
  completion_rate: number;
  default_rate: number;
  created_at?: Date;
}

export interface CircleAnalytics {
  circleId: string;
  circleName: string;
  creatorId: string;
  status: string;
  totalContributionsCount: number;
  confirmedContributionsCount: number;
  missedContributionsCount: number;
  totalSaved: string;
  completionRate: number;
  defaultRate: number;
  activeMembersCount: number;
  defaultedMembersCount: number;
}

/**
 * Aggregate and save analytics data for today.
 */
export async function aggregateDailyAnalytics(): Promise<void> {
  // First ensure historical data is backfilled so we don't have gaps.
  await backfillHistoricalDailyAnalytics();

  // 1. Calculate total saved (sum of confirmed contributions in USDC)
  const savedRes = await query<{ total: string }>(
    "SELECT COALESCE(SUM(amount_usdc), 0)::text as total FROM contributions WHERE status = 'confirmed'"
  );
  const totalSaved = savedRes.rows[0]?.total || "0";

  // 2. Calculate active circles count
  const circlesRes = await query<{ count: number }>(
    "SELECT COUNT(*)::int as count FROM circles WHERE status = 'active' AND deleted_at IS NULL"
  );
  const activeCircles = circlesRes.rows[0]?.count || 0;

  // 3. Calculate circle completion rate (completed / (completed + cancelled))
  const compRateRes = await query<{ rate: string }>(
    `SELECT
       COALESCE(
         (COUNT(*) FILTER (WHERE status = 'completed'))::numeric / NULLIF(COUNT(*) FILTER (WHERE status IN ('completed', 'cancelled')), 0) * 100,
         100.00
       )::text as rate
     FROM circles
     WHERE deleted_at IS NULL`
  );
  const completionRate = parseFloat(compRateRes.rows[0]?.rate || "100.00");

  // 4. Calculate contribution default rate (missed / (confirmed + missed))
  const defRateRes = await query<{ rate: string }>(
    `SELECT
       COALESCE(
         (COUNT(*) FILTER (WHERE status = 'missed'))::numeric / NULLIF(COUNT(*) FILTER (WHERE status IN ('confirmed', 'missed')), 0) * 100,
         0.00
       )::text as rate
     FROM contributions`
  );
  const defaultRate = parseFloat(defRateRes.rows[0]?.rate || "0.00");

  // 5. Insert or update today's analytics row
  await query(
    `INSERT INTO daily_analytics (date, total_saved, active_circles, completion_rate, default_rate)
     VALUES (CURRENT_DATE, $1, $2, $3, $4)
     ON CONFLICT (date) DO UPDATE
     SET total_saved = EXCLUDED.total_saved,
         active_circles = EXCLUDED.active_circles,
         completion_rate = EXCLUDED.completion_rate,
         default_rate = EXCLUDED.default_rate`,
    [totalSaved, activeCircles, completionRate, defaultRate]
  );
}

/**
 * Backfill historical daily analytics since the first circle was created.
 */
export async function backfillHistoricalDailyAnalytics(): Promise<void> {
  const countRes = await query("SELECT COUNT(*) FROM daily_analytics");
  const count = parseInt(countRes.rows[0]?.count || "0", 10);
  if (count > 0) return; // Already has aggregated data

  const firstCircleRes = await query("SELECT MIN(created_at) as date FROM circles");
  const firstDateStr = firstCircleRes.rows[0]?.date;
  if (!firstDateStr) return; // No circles to backfill for

  const firstDate = new Date(firstDateStr);
  const today = new Date();
  
  const currentDate = new Date(firstDate);
  currentDate.setHours(0, 0, 0, 0);
  today.setHours(0, 0, 0, 0);

  while (currentDate < today) {
    const dateStr = currentDate.toISOString().split("T")[0];

    // Compute stats up to dateStr
    const savedRes = await query<{ total: string }>(
      "SELECT COALESCE(SUM(amount_usdc), 0)::text as total FROM contributions WHERE status = 'confirmed' AND created_at <= $1",
      [currentDate]
    );
    const totalSaved = savedRes.rows[0]?.total || "0";

    const circlesRes = await query<{ count: number }>(
      "SELECT COUNT(*)::int as count FROM circles WHERE status = 'active' AND created_at <= $1 AND (deleted_at IS NULL OR deleted_at > $1)",
      [currentDate]
    );
    const activeCircles = circlesRes.rows[0]?.count || 0;

    const compRateRes = await query<{ rate: string }>(
      `SELECT
         COALESCE(
           (COUNT(*) FILTER (WHERE status = 'completed'))::numeric / NULLIF(COUNT(*) FILTER (WHERE status IN ('completed', 'cancelled')), 0) * 100,
           100.00
         )::text as rate
       FROM circles
       WHERE created_at <= $1 AND (deleted_at IS NULL OR deleted_at > $1)`,
       [currentDate]
    );
    const completionRate = parseFloat(compRateRes.rows[0]?.rate || "100.00");

    const defRateRes = await query<{ rate: string }>(
      `SELECT
         COALESCE(
           (COUNT(*) FILTER (WHERE status = 'missed'))::numeric / NULLIF(COUNT(*) FILTER (WHERE status IN ('confirmed', 'missed')), 0) * 100,
           0.00
         )::text as rate
       FROM contributions
       WHERE created_at <= $1`,
       [currentDate]
    );
    const defaultRate = parseFloat(defRateRes.rows[0]?.rate || "0.00");

    await query(
      `INSERT INTO daily_analytics (date, total_saved, active_circles, completion_rate, default_rate)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (date) DO NOTHING`,
      [dateStr, totalSaved, activeCircles, completionRate, defaultRate]
    );

    currentDate.setDate(currentDate.getDate() + 1);
  }
}

/**
 * Fetch daily aggregated analytics for charts (time series).
 */
export async function getDailyAnalytics(): Promise<DailyAnalyticsRow[]> {
  await backfillHistoricalDailyAnalytics();
  
  // Calculate today's on-the-fly and combine to make sure we always include today.
  // First, get historical rows from DB
  const { rows } = await query<DailyAnalyticsRow>(
    "SELECT date::text, total_saved, active_circles, completion_rate, default_rate FROM daily_analytics ORDER BY date ASC"
  );
  
  // Get today's values on-the-fly to return real-time info
  const savedRes = await query<{ total: string }>(
    "SELECT COALESCE(SUM(amount_usdc), 0)::text as total FROM contributions WHERE status = 'confirmed'"
  );
  const totalSaved = savedRes.rows[0]?.total || "0";

  const circlesRes = await query<{ count: number }>(
    "SELECT COUNT(*)::int as count FROM circles WHERE status = 'active' AND deleted_at IS NULL"
  );
  const activeCircles = circlesRes.rows[0]?.count || 0;

  const compRateRes = await query<{ rate: string }>(
    `SELECT
       COALESCE(
         (COUNT(*) FILTER (WHERE status = 'completed'))::numeric / NULLIF(COUNT(*) FILTER (WHERE status IN ('completed', 'cancelled')), 0) * 100,
         100.00
       )::text as rate
     FROM circles
     WHERE deleted_at IS NULL`
  );
  const completionRate = parseFloat(compRateRes.rows[0]?.rate || "100.00");

  const defRateRes = await query<{ rate: string }>(
    `SELECT
       COALESCE(
         (COUNT(*) FILTER (WHERE status = 'missed'))::numeric / NULLIF(COUNT(*) FILTER (WHERE status IN ('confirmed', 'missed')), 0) * 100,
         0.00
       )::text as rate
     FROM contributions`
  );
  const defaultRate = parseFloat(defRateRes.rows[0]?.rate || "0.00");

  const todayStr = new Date().toISOString().split("T")[0];
  
  // Check if today already exists in the rows. If so, update it, else append.
  const todayIndex = rows.findIndex(r => r.date === todayStr);
  const todayRow: DailyAnalyticsRow = {
    date: todayStr,
    total_saved: totalSaved,
    active_circles: activeCircles,
    completion_rate: completionRate,
    default_rate: defaultRate
  };

  if (todayIndex >= 0) {
    rows[todayIndex] = todayRow;
  } else {
    rows.push(todayRow);
  }

  return rows;
}

export type OnboardingEventType = "start" | "step_view" | "complete" | "skip";

export interface OnboardingEventInput {
  userId: string;
  eventType: OnboardingEventType;
  step?: number | null;
  totalSteps?: number | null;
  metadata?: Record<string, unknown> | null;
}

export interface OnboardingEventRow {
  id: string;
  user_id: string;
  event_type: OnboardingEventType;
  step: number | null;
  total_steps: number | null;
  metadata: Record<string, unknown> | null;
  created_at: Date;
}

export interface OnboardingCompletionStats {
  started: number;
  completed: number;
  skipped: number;
  inProgress: number;
  completionRate: number;
  skipRate: number;
  stepViews: Record<number, number>;
}

/**
 * Persist a single onboarding funnel event (start, step_view, complete, skip).
 * Failures are logged and swallowed so analytics never breaks the user journey.
 */
export async function trackOnboardingEvent(input: OnboardingEventInput): Promise<void> {
  const { userId, eventType, step = null, totalSteps = null, metadata = null } = input;

  if (!userId) {
    logger.warn("trackOnboardingEvent called without userId", { eventType });
    return;
  }

  try {
    await query(
      `INSERT INTO onboarding_events (user_id, event_type, step, total_steps, metadata)
       VALUES ($1, $2, $3, $4, $5::jsonb)`,
      [userId, eventType, step, totalSteps, metadata ? JSON.stringify(metadata) : null]
    );
  } catch (err) {
    logger.error("Failed to track onboarding event", {
      userId,
      eventType,
      step,
      error: err instanceof Error ? err.message : String(err),
    });
  }
}

/**
 * Fetch raw onboarding events, optionally filtered by user and/or event type.
 */
export async function getOnboardingEvents(filters?: {
  userId?: string;
  eventType?: OnboardingEventType;
  limit?: number;
}): Promise<OnboardingEventRow[]> {
  const conditions: string[] = [];
  const params: unknown[] = [];

  if (filters?.userId) {
    params.push(filters.userId);
    conditions.push(`user_id = $${params.length}`);
  }
  if (filters?.eventType) {
    params.push(filters.eventType);
    conditions.push(`event_type = $${params.length}`);
  }

  const where = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";
  const limit = Math.min(Math.max(filters?.limit ?? 500, 1), 5000);
  params.push(limit);

  const { rows } = await query<OnboardingEventRow>(
    `SELECT id, user_id, event_type, step, total_steps, metadata, created_at
     FROM onboarding_events
     ${where}
     ORDER BY created_at DESC
     LIMIT $${params.length}`,
    params
  );

  return rows;
}

/**
 * Aggregate onboarding funnel metrics for reporting.
 * Completion rate = completed / started (0 when nobody has started).
 */
export async function getOnboardingCompletionStats(): Promise<OnboardingCompletionStats> {
  const { rows } = await query<{ event_type: OnboardingEventType; count: number }>(
    `SELECT event_type, COUNT(DISTINCT user_id)::int AS count
     FROM onboarding_events
     GROUP BY event_type`
  );

  const counts: Record<string, number> = {};
  for (const row of rows) counts[row.event_type] = row.count;

  const started = counts["start"] ?? 0;
  const completed = counts["complete"] ?? 0;
  const skipped = counts["skip"] ?? 0;
  const inProgress = Math.max(started - completed - skipped, 0);

  const stepRes = await query<{ step: number; count: number }>(
    `SELECT step, COUNT(DISTINCT user_id)::int AS count
     FROM onboarding_events
     WHERE event_type = 'step_view' AND step IS NOT NULL
     GROUP BY step
     ORDER BY step ASC`
  );
  const stepViews: Record<number, number> = {};
  for (const row of stepRes.rows) stepViews[row.step] = row.count;

  return {
    started,
    completed,
    skipped,
    inProgress,
    completionRate: started > 0 ? Math.round((completed / started) * 10000) / 100 : 0,
    skipRate: started > 0 ? Math.round((skipped / started) * 10000) / 100 : 0,
    stepViews,
  };
}

export interface SmsDeliveryStats {
  total: number;
  delivered: number;
  failed: number;
  pending: number;
  delivery_rate: number;
}

/**
 * Fetch SMS delivery rate stats for the admin dashboard.
 */
export async function getSmsDeliveryStats(): Promise<SmsDeliveryStats> {
  const { rows } = await query<{ status: string; count: string }>(
    `SELECT status, COUNT(*)::text as count FROM sms_logs GROUP BY status`
  );
  const counts: Record<string, number> = {};
  for (const row of rows) counts[row.status] = parseInt(row.count, 10);
  const delivered = counts["delivered"] ?? 0;
  const failed = counts["failed"] ?? 0;
  const pending = counts["pending"] ?? 0;
  const total = delivered + failed + pending;
  return {
    total,
    delivered,
    failed,
    pending,
    delivery_rate: total > 0 ? Math.round((delivered / total) * 10000) / 100 : 0,
  };
}

export interface ReminderDeliveryStats {
  total: number;
  sent: number;
  failed: number;
  skipped: number;
  delivery_rate: number;
  by_type: Record<string, { total: number; sent: number; failed: number; skipped: number; delivery_rate: number }>;
}

/**
 * Record the outcome of a contribution reminder delivery attempt.
 * Outcomes are tracked per reminder type (e.g. "48h", "24h", "2h") so the
 * analytics dashboard can report reminder delivery rates.
 */
export async function recordReminderDelivery(
  reminderType: string,
  status: "sent" | "failed" | "skipped",
  circleId?: string,
  userId?: string
): Promise<void> {
  try {
    await query(
      `INSERT INTO reminder_delivery_logs (reminder_type, status, circle_id, user_id)
       VALUES ($1, $2, $3, $4)`,
      [reminderType, status, circleId ?? null, userId ?? null]
    );
  } catch (err) {
    // Analytics logging must never break reminder delivery.
    logger.error({ err, reminderType, status }, "Failed to record reminder delivery outcome");
  }
}

/**
 * Fetch reminder delivery rate stats for the admin dashboard.
 */
export async function getReminderDeliveryStats(): Promise<ReminderDeliveryStats> {
  const { rows } = await query<{ reminder_type: string; status: string; count: string }>(
    `SELECT reminder_type, status, COUNT(*)::text as count
     FROM reminder_delivery_logs
     GROUP BY reminder_type, status`
  );

  const totals = { sent: 0, failed: 0, skipped: 0 };
  const byType: ReminderDeliveryStats["by_type"] = {};

  for (const row of rows) {
    const count = parseInt(row.count, 10);
    const type = row.reminder_type || "unknown";
    if (!byType[type]) {
      byType[type] = { total: 0, sent: 0, failed: 0, skipped: 0, delivery_rate: 0 };
    }
    if (row.status === "sent" || row.status === "failed" || row.status === "skipped") {
      byType[type][row.status] += count;
      totals[row.status] += count;
    }
    byType[type].total += count;
  }

  for (const type of Object.keys(byType)) {
    const stats = byType[type];
    stats.delivery_rate = stats.total > 0 ? Math.round((stats.sent / stats.total) * 10000) / 100 : 0;
  }

  const total = totals.sent + totals.failed + totals.skipped;
  return {
    total,
    sent: totals.sent,
    failed: totals.failed,
    skipped: totals.skipped,
    delivery_rate: total > 0 ? Math.round((totals.sent / total) * 10000) / 100 : 0,
    by_type: byType,
  };
}

/**
 * Fetch per-circle analytics for admins.
 */
export async function adminGetPerCircleAnalytics(): Promise<CircleAnalytics[]> {
  const { rows } = await query<CircleAnalytics>(
    `WITH contrib_stats AS (
       SELECT
         circle_id,
         COUNT(id) AS total_count,
         COUNT(id) FILTER (WHERE status = 'confirmed') AS confirmed_count,
         COUNT(id) FILTER (WHERE status = 'missed') AS missed_count,
         SUM(amount_usdc) FILTER (WHERE status = 'confirmed') AS total_saved
       FROM contributions
       GROUP BY circle_id
     ),
     member_stats AS (
       SELECT
         circle_id,
         COUNT(id) FILTER (WHERE status = 'active') AS active_count,
         COUNT(id) FILTER (WHERE status = 'defaulted') AS defaulted_count
       FROM members
       GROUP BY circle_id
     )
     SELECT
       c.id AS "circleId",
       c.name AS "circleName",
       c.creator_id AS "creatorId",
       c.status AS "status",
       COALESCE(cs.total_count, 0)::int AS "totalContributionsCount",
       COALESCE(cs.confirmed_count, 0)::int AS "confirmedContributionsCount",
       COALESCE(cs.missed_count, 0)::int AS "missedContributionsCount",
       COALESCE(cs.total_saved, 0)::text AS "totalSaved",
       ROUND(
         COALESCE(
           (cs.confirmed_count)::numeric / NULLIF(cs.confirmed_count + cs.missed_count, 0) * 100,
           100.00
         ), 2
       )::float AS "completionRate",
       ROUND(
         COALESCE(
           (cs.missed_count)::numeric / NULLIF(cs.confirmed_count + cs.missed_count, 0) * 100,
           0.00
         ), 2
       )::float AS "defaultRate",
       COALESCE(ms.active_count, 0)::int AS "activeMembersCount",
       COALESCE(ms.defaulted_count, 0)::int AS "defaultedMembersCount"
     FROM circles c
     LEFT JOIN contrib_stats cs ON cs.circle_id = c.id
     LEFT JOIN member_stats ms ON ms.circle_id = c.id
     WHERE c.deleted_at IS NULL
     ORDER BY c.created_at DESC`
  );
  return rows;
}
