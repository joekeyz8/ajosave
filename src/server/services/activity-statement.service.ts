import { query } from "@/lib/db";
import logger from "@/lib/logger";
import { createCsvStream, type CsvColumn } from "@/lib/streaming-export";
import { notifyUser } from "@/server/services/notification.service";

export interface ActivityEntry {
  type:
    | "contribution"
    | "payout_received"
    | "circle_joined"
    | "circle_completed"
    | "fee"
    | "penalty";
  circleId: string;
  circleName: string;
  amountUsdc?: string;
  cycleNumber?: number;
  txHash?: string;
  occurredAt: Date;
  description: string;
}

export interface ActivityStatement {
  userId: string;
  generatedAt: Date;
  periodStart: Date;
  periodEnd: Date;
  totalContributedUsdc: string;
  totalReceivedUsdc: string;
  totalFeesUsdc: string;
  totalPenaltiesUsdc: string;
  circleCount: number;
  entries: ActivityEntry[];
}

export interface StatementTableRow {
  type: ActivityEntry["type"];
  date: string;
  circle: string;
  description: string;
  amount: string;
  currency: "USDC";
}

export interface ActivityStatementRequestResult {
  status: "ready" | "queued";
  statement?: ActivityStatement;
  downloadUrl?: string;
  jobId?: string;
}

// Ranges spanning more than this many days are generated asynchronously.
const ASYNC_THRESHOLD_DAYS = 90;
const DAY_MS = 24 * 60 * 60 * 1000;

const STATEMENT_CSV_COLUMNS: CsvColumn<StatementTableRow>[] = [
  { header: "Type", accessor: (r) => r.type },
  { header: "Date", accessor: (r) => r.date },
  { header: "Circle", accessor: (r) => r.circle },
  { header: "Description", accessor: (r) => r.description },
  { header: "Amount", accessor: (r) => r.amount },
  { header: "Currency", accessor: (r) => r.currency },
];

export function toStatementTableRows(statement: ActivityStatement): StatementTableRow[] {
  return statement.entries.map((e) => ({
    type: e.type,
    date: e.occurredAt.toISOString(),
    circle: e.circleName,
    description: e.description,
    amount: e.amountUsdc ?? "0",
    currency: "USDC" as const,
  }));
}

export function createStatementCsvStream(statement: ActivityStatement) {
  return createCsvStream(toStatementTableRows(statement), STATEMENT_CSV_COLUMNS);
}

export async function generateActivityStatement(
  userId: string,
  opts: { from?: Date; to?: Date } = {}
): Promise<ActivityStatement> {
  const periodEnd = opts.to ?? new Date();
  const periodStart = opts.from ?? new Date(periodEnd.getTime() - 365 * 24 * 60 * 60 * 1000);

  // Get confirmed contributions
  const contribResult = await query<{
    id: string;
    circle_id: string;
    circle_name: string;
    cycle_number: number;
    amount_usdc: string;
    tx_hash: string | null;
    created_at: Date;
  }>(
    `SELECT c.id, c.circle_id, ci.name AS circle_name, c.cycle_number,
            c.amount_usdc, c.tx_hash, c.created_at
     FROM contributions c
     JOIN members m ON m.id = c.member_id
     JOIN circles ci ON ci.id = c.circle_id
     WHERE m.user_id = $1
       AND c.status = 'confirmed'
       AND c.created_at BETWEEN $2 AND $3
     ORDER BY c.created_at DESC`,
    [userId, periodStart, periodEnd]
  );

  // Get payouts received
  const payoutResult = await query<{
    id: string;
    circle_id: string;
    circle_name: string;
    cycle_number: number;
    amount_usdc: string;
    tx_hash: string;
    paid_at: Date;
  }>(
    `SELECT p.id, p.circle_id, ci.name AS circle_name, p.cycle_number,
            p.amount_usdc, p.tx_hash, p.paid_at
     FROM payouts p
     JOIN members m ON m.id = p.recipient_member_id
     JOIN circles ci ON ci.id = p.circle_id
     WHERE m.user_id = $1
       AND p.paid_at BETWEEN $2 AND $3
     ORDER BY p.paid_at DESC`,
    [userId, periodStart, periodEnd]
  );

  // Get platform fees charged to the user
  const feeResult = await query<{
    id: string;
    circle_id: string;
    circle_name: string;
    cycle_number: number | null;
    amount_usdc: string;
    tx_hash: string | null;
    created_at: Date;
  }>(
    `SELECT f.id, f.circle_id, ci.name AS circle_name, f.cycle_number,
            f.amount_usdc, f.tx_hash, f.created_at
     FROM platform_fees f
     JOIN circles ci ON ci.id = f.circle_id
     WHERE f.user_id = $1
       AND f.created_at BETWEEN $2 AND $3
     ORDER BY f.created_at DESC`,
    [userId, periodStart, periodEnd]
  );

  // Get penalties charged to the user
  const penaltyResult = await query<{
    id: string;
    circle_id: string;
    circle_name: string;
    cycle_number: number | null;
    amount_usdc: string;
    reason: string | null;
    created_at: Date;
  }>(
    `SELECT p.id, p.circle_id, ci.name AS circle_name, p.cycle_number,
            p.amount_usdc, p.reason, p.created_at
     FROM penalties p
     JOIN circles ci ON ci.id = p.circle_id
     WHERE p.user_id = $1
       AND p.created_at BETWEEN $2 AND $3
     ORDER BY p.created_at DESC`,
    [userId, periodStart, periodEnd]
  );

  // Build and sort entries chronologically (newest first)
  const entries: ActivityEntry[] = [
    ...contribResult.rows.map((r) => ({
      type: "contribution" as const,
      circleId: r.circle_id,
      circleName: r.circle_name,
      amountUsdc: r.amount_usdc,
      cycleNumber: r.cycle_number,
      txHash: r.tx_hash ?? undefined,
      occurredAt: r.created_at,
      description: `Contributed ${r.amount_usdc} USDC to ${r.circle_name} (cycle ${r.cycle_number})`,
    })),
    ...payoutResult.rows.map((r) => ({
      type: "payout_received" as const,
      circleId: r.circle_id,
      circleName: r.circle_name,
      amountUsdc: r.amount_usdc,
      cycleNumber: r.cycle_number,
      txHash: r.tx_hash,
      occurredAt: r.paid_at,
      description: `Received payout of ${r.amount_usdc} USDC from ${r.circle_name} (cycle ${r.cycle_number})`,
    })),
    ...feeResult.rows.map((r) => ({
      type: "fee" as const,
      circleId: r.circle_id,
      circleName: r.circle_name,
      amountUsdc: r.amount_usdc,
      cycleNumber: r.cycle_number ?? undefined,
      txHash: r.tx_hash ?? undefined,
      occurredAt: r.created_at,
      description: `Platform fee of ${r.amount_usdc} USDC for ${r.circle_name}`,
    })),
    ...penaltyResult.rows.map((r) => ({
      type: "penalty" as const,
      circleId: r.circle_id,
      circleName: r.circle_name,
      amountUsdc: r.amount_usdc,
      cycleNumber: r.cycle_number ?? undefined,
      occurredAt: r.created_at,
      description: `Penalty of ${r.amount_usdc} USDC in ${r.circle_name}${
        r.reason ? ` (${r.reason})` : ""
      }`,
    })),
  ].sort((a, b) => b.occurredAt.getTime() - a.occurredAt.getTime());

  const totalContributedUsdc = contribResult.rows
    .reduce((sum, r) => sum + parseFloat(r.amount_usdc), 0)
    .toFixed(7);

  const totalReceivedUsdc = payoutResult.rows
    .reduce((sum, r) => sum + parseFloat(r.amount_usdc), 0)
    .toFixed(7);

  const totalFeesUsdc = feeResult.rows
    .reduce((sum, r) => sum + parseFloat(r.amount_usdc), 0)
    .toFixed(7);

  const totalPenaltiesUsdc = penaltyResult.rows
    .reduce((sum, r) => sum + parseFloat(r.amount_usdc), 0)
    .toFixed(7);

  const circleIds = new Set(entries.map((e) => e.circleId));

  logger.info(
    { userId, periodStart, periodEnd, entryCount: entries.length },
    "activity statement generated"
  );

  return {
    userId,
    generatedAt: new Date(),
    periodStart,
    periodEnd,
    totalContributedUsdc,
    totalReceivedUsdc,
    totalFeesUsdc,
    totalPenaltiesUsdc,
    circleCount: circleIds.size,
    entries,
  };
}

/**
 * Request an activity statement for a date range.
 *
 * Small ranges are generated synchronously and returned immediately.
 * Large ranges are enqueued as an async job; when the job completes the
 * download link is delivered to the user via notification.service.
 */
export async function requestActivityStatement(
  userId: string,
  from: Date,
  to: Date
): Promise<ActivityStatementRequestResult> {
  const rangeDays = (to.getTime() - from.getTime()) / DAY_MS;

  if (rangeDays <= ASYNC_THRESHOLD_DAYS) {
    const statement = await generateActivityStatement(userId, { from, to });
    return { status: "ready", statement };
  }

  const jobId = `stmt_${userId}_${from.getTime()}_${to.getTime()}`;

  logger.info(
    { userId, from, to, rangeDays, jobId },
    "activity statement queued for async generation"
  );

  // Fire-and-forget async generation; errors are logged and reported to the user.
  void (async () => {
    try {
      const statement = await generateActivityStatement(userId, { from, to });
      const downloadUrl = `/api/activity-statements/${encodeURIComponent(jobId)}/download`;
      await notifyUser(userId, {
        title: "Your activity statement is ready",
        body: `Your activity statement for ${from.toISOString().slice(0, 10)} to ${to
          .toISOString()
          .slice(0, 10)} is ready to download.`,
        channels: ["email", "sms"],
        data: { downloadUrl, jobId },
      });
      logger.info({ userId, jobId }, "activity statement delivered");
    } catch (err) {
      logger.error({ err, userId, jobId }, "activity statement generation failed");
      await notifyUser(userId, {
        title: "Activity statement failed",
        body: "We could not generate your activity statement. Please try again.",
        channels: ["email"],
        data: { jobId },
      }).catch(() => undefined);
    }
  })();

  return { status: "queued", jobId };
}
