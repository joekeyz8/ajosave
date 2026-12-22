import { NextResponse } from "next/server";
import { query } from "@/lib/db";
import { withErrorHandler, withRouteRateLimit } from "@/server/middleware";
import {
  getDailyAnalytics,
  getAnalyticsDateRange,
  type AnalyticsPeriod,
  type DailyAnalyticsRow,
} from "@/server/services/analytics.service";
import type { ApiResponse } from "@/types";

export interface PlatformStats {
  totalCircles: number;
  activeCircles: number;
  completedCircles: number;
  totalUsdcDistributed: string;
  totalMembers: number;
  avgCircleSize: number;
  avgCycleDurationDays: number;
}

export interface AnalyticsMetrics {
  period: AnalyticsPeriod;
  from: string;
  to: string;
  rows: DailyAnalyticsRow[];
  totals: {
    activeUsers: number;
    circlesByStatus: Record<string, number>;
    ngnContributionVolume: string;
    usdcPayoutVolume: string;
    disputeRate: number;
  };
}

const PERIODS: readonly AnalyticsPeriod[] = ["daily", "weekly", "monthly"];

function parsePeriod(value: string | null): AnalyticsPeriod {
  return PERIODS.includes(value as AnalyticsPeriod) ? (value as AnalyticsPeriod) : "daily";
}

function parseDate(value: string | null): string | undefined {
  if (!value) return undefined;
  return /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : undefined;
}

function csvEscape(value: unknown): string {
  const str = value === null || value === undefined ? "" : String(value);
  return /[",\n\r]/.test(str) ? `"${str.replace(/"/g, '""')}"` : str;
}

function toCsv(rows: DailyAnalyticsRow[]): string {
  const columns: (keyof DailyAnalyticsRow)[] = [
    "date",
    "activeUsers",
    "circlesActive",
    "circlesCompleted",
    "circlesCancelled",
    "ngnContributionVolume",
    "usdcPayoutVolume",
    "disputesOpened",
    "disputesResolved",
    "disputeRate",
  ];
  const header = columns.join(",");
  const body = rows.map((row) => columns.map((col) => csvEscape(row[col])).join(","));
  return [header, ...body].join("\n");
}

function summarize(rows: DailyAnalyticsRow[]): AnalyticsMetrics["totals"] {
  const circlesByStatus: Record<string, number> = {};
  let activeUsers = 0;
  let ngn = 0;
  let usdc = 0;
  let disputesOpened = 0;
  let disputesResolved = 0;

  for (const row of rows) {
    activeUsers = Math.max(activeUsers, row.activeUsers);
    circlesByStatus.active = (circlesByStatus.active ?? 0) + row.circlesActive;
    circlesByStatus.completed = (circlesByStatus.completed ?? 0) + row.circlesCompleted;
    circlesByStatus.cancelled = (circlesByStatus.cancelled ?? 0) + row.circlesCancelled;
    ngn += Number(row.ngnContributionVolume ?? 0);
    usdc += Number(row.usdcPayoutVolume ?? 0);
    disputesOpened += row.disputesOpened;
    disputesResolved += row.disputesResolved;
  }

  const disputeRate =
    disputesOpened > 0 ? Number((disputesResolved / disputesOpened).toFixed(4)) : 0;

  return {
    activeUsers,
    circlesByStatus,
    ngnContributionVolume: ngn.toFixed(2),
    usdcPayoutVolume: usdc.toFixed(2),
    disputeRate,
  };
}

export const GET = withRouteRateLimit(withErrorHandler(async (request: Request) => {
  const { searchParams } = new URL(request.url);
  const period = parsePeriod(searchParams.get("period"));
  const from = parseDate(searchParams.get("from"));
  const to = parseDate(searchParams.get("to"));
  const format = searchParams.get("format");

  const range = getAnalyticsDateRange(period, from, to);
  const rows = await getDailyAnalytics({ period, from: range.from, to: range.to });

  if (format === "csv") {
    const csv = toCsv(rows);
    return new NextResponse(csv, {
      status: 200,
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="daily-analytics-${period}-${range.from}-${range.to}.csv"`,
        "Cache-Control": "private, max-age=60",
      },
    });
  }

  const data: AnalyticsMetrics = {
    period,
    from: range.from,
    to: range.to,
    rows,
    totals: summarize(rows),
  };

  return NextResponse.json<ApiResponse<AnalyticsMetrics>>({ success: true, data });
}));

export const getPlatformStats = withRouteRateLimit(withErrorHandler(async () => {
  const { rows } = await query<PlatformStats>(`
    SELECT
      COUNT(*)::int                                                   AS "totalCircles",
      COUNT(*) FILTER (WHERE status = 'active')::int                 AS "activeCircles",
      COUNT(*) FILTER (WHERE status = 'completed')::int              AS "completedCircles",
      COALESCE(
        (SELECT SUM(amount_usdc)::text FROM payouts), '0'
      )                                                               AS "totalUsdcDistributed",
      COALESCE(
        (SELECT COUNT(*)::int FROM members WHERE status = 'active'), 0
      )                                                               AS "totalMembers",
      ROUND(AVG(max_members))::int                                    AS "avgCircleSize",
      ROUND(AVG(
        CASE cycle_frequency
          WHEN 'weekly'   THEN 7
          WHEN 'biweekly' THEN 14
          WHEN 'monthly'  THEN 30
        END
      ))::int                                                         AS "avgCycleDurationDays"
    FROM circles
  `);

  return NextResponse.json<ApiResponse<PlatformStats>>({ success: true, data: rows[0] });
}));
