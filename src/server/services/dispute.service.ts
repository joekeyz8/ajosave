import logger from "@/lib/logger";
import { query } from "@/lib/db";
import { randomUUID } from "crypto";
import type { Dispute, DisputeType, DisputeStatus } from "@/types";
import { recordDisputeEvent, broadcastDisputeEvent } from "./dispute-timeline.service";

async function recordAndBroadcastDisputeEvent(
  disputeId: string,
  eventType: string,
  actorId: string | null,
  detail: string
): Promise<void> {
  await recordDisputeEvent(disputeId, eventType, actorId, detail);
  await broadcastDisputeEvent(disputeId, {
    disputeId,
    eventType,
    actorId,
    detail,
    timestamp: new Date().toISOString(),
  });
}

export async function createDispute(
  contributionId: string | undefined,
  memberId: string,
  circleId: string,
  reason: string,
  type: DisputeType = "other",
  evidence?: string,
  paystackReference?: string
): Promise<Dispute> {
  const { rows } = await query<Dispute>(
    `INSERT INTO disputes
       (id, contribution_id, member_id, circle_id, paystack_reference,
        type, reason, evidence, status, created_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'open', NOW())
     RETURNING
       id, contribution_id as "contributionId", member_id as "memberId",
       circle_id as "circleId", paystack_reference as "paystackReference",
       type, reason, evidence, status,
       resolution_notes as "resolutionNotes", resolved_by as "resolvedBy",
       created_at as "createdAt", resolved_at as "resolvedAt"`,
    [randomUUID(), contributionId || null, memberId, circleId, paystackReference || null, type, reason, evidence || null]
  );

  await recordAndBroadcastDisputeEvent(rows[0].id, "created", memberId, `Dispute raised: ${reason}`);
  if (evidence) {
    await recordAndBroadcastDisputeEvent(rows[0].id, "evidence_added", memberId, `Evidence submitted: ${evidence}`);
  }

  notifyAdminsOfNewDispute(circleId, reason, type).catch((err) =>
    logger.error("[dispute] Admin notification failed:", err)
  );

  return rows[0];
}

async function notifyAdminsOfNewDispute(circleId: string, reason: string, type: string): Promise<void> {
  const { rows: admins } = await query<{ email: string | null; phone: string | null }>(
    `SELECT email, phone FROM users WHERE role = 'admin' AND deleted_at IS NULL`
  );

  const { sendEmail } = await import("@/lib/email");
  const { sendSms } = await import("@/lib/sms");

  await Promise.allSettled(
    admins.map(async (admin) => {
      if (admin.email) {
        await sendEmail({
          to: admin.email,
          subject: "New Dispute Submitted",
          html: `<p>A new <strong>${type}</strong> dispute was submitted for circle <code>${circleId}</code>.</p><p>${reason}</p><p>Review it in the <a href="/admin">Admin Dashboard</a>.</p>`,
        });
      }
      if (admin.phone) {
        await sendSms(admin.phone, `Ajosave: New ${type} dispute on circle ${circleId}. Review in admin panel.`);
      }
    })
  );
}

export async function getDisputesByCircle(circleId: string): Promise<Dispute[]> {
  const { rows } = await query<Dispute>(
    `SELECT
       id, contribution_id as "contributionId", member_id as "memberId",
       circle_id as "circleId", paystack_reference as "paystackReference",
       type, reason, evidence, status,
       resolution_notes as "resolutionNotes", resolved_by as "resolvedBy",
       created_at as "createdAt", resolved_at as "resolvedAt"
     FROM disputes WHERE circle_id = $1 ORDER BY created_at DESC`,
    [circleId]
  );
  return rows;
}

export async function getDisputesByMember(memberId: string): Promise<Dispute[]> {
  const { rows } = await query<Dispute>(
    `SELECT
       id, contribution_id as "contributionId", member_id as "memberId",
       circle_id as "circleId", paystack_reference as "paystackReference",
       type, reason, evidence, status,
       resolution_notes as "resolutionNotes", resolved_by as "resolvedBy",
       created_at as "createdAt", resolved_at as "resolvedAt"
     FROM disputes WHERE member_id = $1 ORDER BY created_at DESC`,
    [memberId]
  );
  return rows;
}

export async function getAllDisputes(): Promise<Dispute[]> {
  const { rows } = await query<Dispute>(
    `SELECT
       id, contribution_id as "contributionId", member_id as "memberId",
       circle_id as "circleId", paystack_reference as "paystackReference",
       type, reason, evidence, status,
       resolution_notes as "resolutionNotes", resolved_by as "resolvedBy",
       created_at as "createdAt", resolved_at as "resolvedAt"
     FROM disputes ORDER BY created_at DESC`
  );
  return rows;
}

export async function updateDisputeStatus(
  disputeId: string,
  status: DisputeStatus
): Promise<Dispute> {
  const { rows } = await query<Dispute>(
    `UPDATE disputes SET status = $2 WHERE id = $1
     RETURNING
       id, contribution_id as "contributionId", member_id as "memberId",
       circle_id as "circleId", paystack_reference as "paystackReference",
       type, reason, evidence, status,
       resolution_notes as "resolutionNotes", resolved_by as "resolvedBy",
       created_at as "createdAt", resolved_at as "resolvedAt"`,
    [disputeId, status]
  );
  if (rows[0]) {
    await recordAndBroadcastDisputeEvent(disputeId, "status_changed", null, `Status changed to ${status}`);
  }
  return rows[0];
}

export async function resolveDispute(
  disputeId: string,
  status: "resolved" | "rejected",
  resolutionNotes: string,
  resolvedBy: string
): Promise<Dispute> {
  const { rows } = await query<Dispute>(
    `UPDATE disputes
       SET status = $2, resolution_notes = $3, resolved_by = $4, resolved_at = NOW()
     WHERE id = $1
     RETURNING
       id, contribution_id as "contributionId", member_id as "memberId",
       circle_id as "circleId", paystack_reference as "paystackReference",
       type, reason, evidence, status,
       resolution_notes as "resolutionNotes", resolved_by as "resolvedBy",
       created_at as "createdAt", resolved_at as "resolvedAt"`,
    [disputeId, status, resolutionNotes, resolvedBy]
  );
  if (rows[0]) {
    await recordAndBroadcastDisputeEvent(
      disputeId,
      "resolved",
      resolvedBy,
      `Dispute ${status}: ${resolutionNotes}`
    );
  }
  return rows[0];
}

export async function confirmContributionFromDispute(
  disputeId: string,
  contributionId: string,
  txHash: string
): Promise<void> {
  await query(
    `UPDATE contributions SET status = 'confirmed', tx_hash = $2 WHERE id = $3`,
    [disputeId, txHash, contributionId]
  );

  const { rows } = await query<{ user_id: string }>(
    `SELECT m.user_id FROM contributions c
     JOIN members m ON m.id = c.member_id
     WHERE c.id = $1`,
    [contributionId]
  );

  if (rows[0]?.user_id) {
    const { incrementReputationOnContribution } = await import("./reputation.service");
    await incrementReputationOnContribution(rows[0].user_id);
  }
}
