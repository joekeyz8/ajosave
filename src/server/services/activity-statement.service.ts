import { query } from "@/lib/db";
import logger from "@/lib/logger";

export interface ActivityEntry {
  type:
    | "contribution"
    | "payout_received"
    | "circle_joined"
    | "circle_completed"
    | "fee_bump";
  circleId: string;
  circleName: string;
  amountUsdc?: string;
  cycleNumber?: number;
  txHash?: string;
  occurredAt: Date;
  description: string;
  /** Reason supplied when the transaction fee was bumped (fee_bump entries only). */
  feeBumpReason?: string;
  /** Additional fee added by the fee bump, in XLM (fee_bump entries only). */
  feeBumpAdditionalFee?: string;
  /** Fee bump costs are absorbed by the platform and never charged to members. */
  feeBumpAbsorbedByPlatform?: boolean;
}

export interface ActivityStatement {
  userId: string;
  generatedAt: Date;
  periodStart: Date;
  periodEnd: Date;
  totalContributedUsdc: string;
  totalReceivedUsdc: string;
  circleCount: number;
  entries: ActivityEntry[];
}

export interface ContributionReceipt {
  contributionId: string;
  userId: string;
  circleId: string;
  circleName: string;
  cycleNumber: number;
  amountUsdc: string;
  amountNgn: string;
  referenceNumber: string;
  paystackReference: string | null;
  txHash: string | null;
  contributedAt: Date;
  generatedAt: Date;
}

export interface ContributionReceiptPdf {
  receipt: ContributionReceipt;
  filename: string;
  contentType: string;
  buffer: Buffer;
}

const USDC_TO_NGN_RATE = 1600;

function formatNgn(amountUsdc: string): string {
  const ngn = parseFloat(amountUsdc) * USDC_TO_NGN_RATE;
  return ngn.toLocaleString("en-NG", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function escapePdfText(value: string): string {
  return value.replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)");
}

function buildReceiptPdfBuffer(lines: string[]): Buffer {
  const content = [
    "BT",
    "/F1 12 Tf",
    "50 780 Td",
    ...lines.flatMap((line, index) => (index === 0 ? [line] : ["0 -20 Td", line])),
    "ET",
  ]
    .map((line) => (line.startsWith("BT") || line.startsWith("ET") || line.startsWith("/F1") || line.startsWith("50 ") || line.startsWith("0 ") ? line : `(${escapePdfText(line)}) Tj`))
    .join("\n");

  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    `<< /Length ${Buffer.byteLength(content, "utf8")} >>\nstream\n${content}\nendstream`,
  ];

  let pdf = "%PDF-1.4\n";
  const offsets: number[] = [];
  objects.forEach((obj, index) => {
    offsets.push(Buffer.byteLength(pdf, "utf8"));
    pdf += `${index + 1} 0 obj\n${obj}\nendobj\n`;
  });

  const xrefOffset = Buffer.byteLength(pdf, "utf8");
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  offsets.forEach((offset) => {
    pdf += `${offset.toString().padStart(10, "0")} 00000 n \n`;
  });
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;

  return Buffer.from(pdf, "utf8");
}

export async function generateContributionReceipt(
  contributionId: string,
  userId: string
): Promise<ContributionReceiptPdf | null> {
  const result = await query<{
    id: string;
    circle_id: string;
    circle_name: string;
    cycle_number: number;
    amount_usdc: string;
    amount_ngn: string | null;
    reference_number: string | null;
    paystack_reference: string | null;
    tx_hash: string | null;
    created_at: Date;
  }>(
    `SELECT c.id, c.circle_id, ci.name AS circle_name, c.cycle_number,
            c.amount_usdc, c.amount_ngn, c.reference_number,
            c.paystack_reference, c.tx_hash, c.created_at
     FROM contributions c
     JOIN members m ON m.id = c.member_id
     JOIN circles ci ON ci.id = c.circle_id
     WHERE c.id = $1
       AND m.user_id = $2
       AND c.status = 'confirmed'
     LIMIT 1`,
    [contributionId, userId]
  );

  const row = result.rows[0];
  if (!row) {
    logger.warn({ contributionId, userId }, "contribution receipt not found");
    return null;
  }

  const amountNgn = row.amount_ngn ?? formatNgn(row.amount_usdc);
  const referenceNumber = row.reference_number ?? row.paystack_reference ?? row.id;

  const receipt: ContributionReceipt = {
    contributionId: row.id,
    userId,
    circleId: row.circle_id,
    circleName: row.circle_name,
    cycleNumber: row.cycle_number,
    amountUsdc: row.amount_usdc,
    amountNgn,
    referenceNumber,
    paystackReference: row.paystack_reference,
    txHash: row.tx_hash,
    contributedAt: row.created_at,
    generatedAt: new Date(),
  };

  const lines = [
    "Contribution Receipt",
    `Circle: ${receipt.circleName}`,
    `Cycle: ${receipt.cycleNumber}`,
    `Amount: NGN ${receipt.amountNgn} / ${receipt.amountUsdc} USDC`,
    `Timestamp: ${receipt.contributedAt.toISOString()}`,
    `Reference: ${receipt.referenceNumber}`,
    ...(receipt.paystackReference ? [`Paystack Reference: ${receipt.paystackReference}`] : []),
    ...(receipt.txHash ? [`Transaction Hash: ${receipt.txHash}`] : []),
    `Generated: ${receipt.generatedAt.toISOString()}`,
  ];

  logger.info(
    { contributionId, userId, referenceNumber },
    "contribution receipt generated"
  );

  return {
    receipt,
    filename: `contribution-receipt-${receipt.referenceNumber}.pdf`,
    contentType: "application/pdf",
    buffer: buildReceiptPdfBuffer(lines),
  };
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

  // Get fee bumps applied to transactions belonging to this user's circles.
  // Fee bump costs are absorbed by the platform and are never charged to members,
  // so they are informational entries only and excluded from member totals.
  const feeBumpResult = await query<{
    id: string;
    circle_id: string;
    circle_name: string;
    tx_hash: string | null;
    reason: string | null;
    additional_fee: string | null;
    created_at: Date;
  }>(
    `SELECT fb.id, fb.circle_id, ci.name AS circle_name, fb.tx_hash,
            fb.reason, fb.additional_fee, fb.created_at
     FROM fee_bumps fb
     JOIN circles ci ON ci.id = fb.circle_id
     WHERE fb.circle_id IN (
             SELECT DISTINCT c.circle_id
             FROM contributions c
             JOIN members m ON m.id = c.member_id
             WHERE m.user_id = $1
           )
       AND fb.created_at BETWEEN $2 AND $3
     ORDER BY fb.created_at DESC`,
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
    ...feeBumpResult.rows.map((r) => {
      const reason = r.reason ?? "network congestion";
      const additionalFee = r.additional_fee ?? "0";
      return {
        type: "fee_bump" as const,
        circleId: r.circle_id,
        circleName: r.circle_name,
        txHash: r.tx_hash ?? undefined,
        occurredAt: r.created_at,
        feeBumpReason: reason,
        feeBumpAdditionalFee: additionalFee,
        feeBumpAbsorbedByPlatform: true,
        description: `Transaction fee bumped for ${r.circle_name} (reason: ${reason}, additional fee: ${additionalFee} XLM — absorbed by the platform, not charged to members)`,
      };
    }),
  ].sort((a, b) => b.occurredAt.getTime() - a.occurredAt.getTime());

  const totalContributedUsdc = contribResult.rows
    .reduce((sum, r) => sum + parseFloat(r.amount_usdc), 0)
    .toFixed(7);

  const totalReceivedUsdc = payoutResult.rows
    .reduce((sum, r) => sum + parseFloat(r.amount_usdc), 0)
    .toFixed(7);

  const circleIds = new Set(entries.map((e) => e.circleId));

  logger.info(
    {
      userId,
      periodStart,
      periodEnd,
      entryCount: entries.length,
      feeBumpCount: feeBumpResult.rows.length,
    },
    "activity statement generated"
  );

  return {
    userId,
    generatedAt: new Date(),
    periodStart,
    periodEnd,
    totalContributedUsdc,
    totalReceivedUsdc,
    circleCount: circleIds.size,
    entries,
  };
}
