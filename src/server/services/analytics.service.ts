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

export type AnalyticsPeriod = "daily" | "weekly" | "monthly";

export interface AdminMetricsPoint {
  /** Period bucket start date (YYYY-MM-DD). */
  date: string;
  activeUsers: number;
  circlesActive: number;
  circlesCompleted: number;
  circlesCancelled: number;
  ngnContributionVolume: string;
  usdcPayoutVolume: string;
  disputeRate: number;
  totalSaved: string;
  completionRate: number;
  defaultRate: number;
}

export interface AdminMetricsSeries {
  period: AnalyticsPeriod;
  points: AdminMetricsPoint[];
}

const PERIOD_TRUNC: Record<AnalyticsPeriod, string> = {
  daily: "day",
  weekly: "week",
  monthly: "month",
};

function toNumber(value: unknown): number {
  const n = typeof value === "number" ? value : parseFloat(String(value ?? "0"));
  return Number.isFinite(n) ? n : 0;
}

/**
 * Fetch pre-aggregated admin metrics for the requested period.
 * Reads exclusively from `daily_analytics` (no live table scans) so the
 * dashboard stays well under the 2s load budget.
 */
export async function getAdminMetricsSeries(
  period: AnalyticsPeriod = "daily",
  limit = 90
): Promise<AdminMetricsSeries> {
  const trunc = PERIOD_TRUNC[period] ?? "day";
  const safeLimit = Math.min(Math.max(Math.trunc(limit) || 90, 1), 366);

  const { rows } = await query<{
    date: string;
    active_users: number;
    circles_active: number;
    circles_completed: number;
    circles_cancelled: number;
    ngn_contribution_volume: string;
    usdc_payout_volume: string;
    dispute_rate: string;
    total_saved: string;
    completion_rate: string;
    default_rate: string;
  }>(
    `SELECT
       date_trunc('${trunc}', date)::date::text AS date,
       COALESCE(SUM(active_users), 0)::int AS active_users,
       COALESCE(MAX(circles_active), 0)::int AS circles_active,
       COALESCE(MAX(circles_completed), 0)::int AS circles_completed,
       COALESCE(MAX(circles_cancelled), 0)::int AS circles_cancelled,
       COALESCE(SUM(ngn_contribution_volume), 0)::text AS ngn_contribution_volume,
       COALESCE(SUM(usdc_payout_volume), 0)::text AS usdc_payout_volume,
       COALESCE(AVG(dispute_rate), 0)::text AS dispute_rate,
       COALESCE(MAX(total_saved), 0)::text AS total_saved,
       COALESCE(AVG(completion_rate), 0)::text AS completion_rate,
       COALESCE(AVG(default_rate), 0)::text AS default_rate
     FROM daily_analytics
     GROUP BY 1
     ORDER BY 1 DESC
     LIMIT $1`,
    [safeLimit]
  );

  const points: AdminMetricsPoint[] = rows
    .map((row) => ({
      date: row.date,
      activeUsers: toNumber(row.active_users),
      circlesActive: toNumber(row.circles_active),
      circlesCompleted: toNumber(row.circles_completed),
      circlesCancelled: toNumber(row.circles_cancelled),
      ngnContributionVolume: String(row.ngn_contribution_volume ?? "0"),
      usdcPayoutVolume: String(row.usdc_payout_volume ?? "0"),
      disputeRate: Math.round(toNumber(row.dispute_rate) * 100) / 100,
      totalSaved: String(row.total_saved ?? "0"),
      completionRate: Math.round(toNumber(row.completion_rate) * 100) / 100,
      defaultRate: Math.round(toNumber(row.default_rate) * 100) / 100,
    }))
    .reverse();

  return { period, points };
}

const CSV_COLUMNS: Array<{ key: keyof AdminMetricsPoint; header: string }> = [
  { key: "date", header: "date" },
  { key: "activeUsers", header: "active_users" },
  { key: "circlesActive", header: "circles_active" },
  { key: "circlesCompleted", header: "circles_completed" },
  { key: "circlesCancelled", header: "circles_cancelled" },
  { key: "ngnContributionVolume", header: "ngn_contribution_volume" },
  { key: "usdcPayoutVolume", header: "usdc_payout_volume" },
  { key: "disputeRate", header: "dispute_rate" },
  { key: "totalSaved", header: "total_saved" },
  { key: "completionRate", header: "completion_rate" },
  { key: "defaultRate", header: "default_rate" },
];

function escapeCsvValue(value: unknown): string {
  const str = value === null || value === undefined ? "" : String(value);
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

/**
 * Serialize admin metrics points to CSV for export.
 */
export function serializeAdminMetricsCsv(points: AdminMetricsPoint[]): string {
  const header = CSV_COLUMNS.map((c) => c.header).join(",");
  const lines = points.map((point) =>
    CSV_COLUMNS.map((c) => escapeCsvValue(point[c.key])).join(",")
  );
  return [header, ...lines].join("\r\n");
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
