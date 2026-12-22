import logger from "@/lib/logger";
/**
 * Stellar Horizon streaming service
 * Monitors incoming USDC payments in real-time using Server-Sent Events (SSE)
 */

import { horizonServer, USDC } from "@/lib/stellar";
import { serverConfig } from "@/server/config";
import { query } from "@/lib/db";
import { Keypair, Horizon } from "@stellar/stellar-sdk";

interface PaymentHandler {
  (_payment: Horizon.ServerApi.PaymentOperationRecord): Promise<void>;
}

let streamCloser: (() => void) | null = null;

/** Backoff configuration */
const INITIAL_BACKOFF_MS = 1_000;
const MAX_BACKOFF_MS = 60_000;
const MAX_CONSECUTIVE_FAILURES = 10;

/** Reconnect state */
let consecutiveFailures = 0;
let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
let streamPaused = false;
let lastCursor: string | null = null;
let activeOnPayment: PaymentHandler | undefined;

/**
 * Compute the backoff delay for the given failure count.
 * 1s, 2s, 4s, 8s, 16s, ... capped at 60s.
 */
function computeBackoffMs(failures: number): number {
  const exponent = Math.max(0, failures - 1);
  const delay = INITIAL_BACKOFF_MS * Math.pow(2, exponent);
  return Math.min(delay, MAX_BACKOFF_MS);
}

/**
 * Fire an alert when the stream is paused after too many consecutive failures.
 */
async function fireStreamAlert(message: string, details: Record<string, unknown>): Promise<void> {
  logger.error(`[horizon-stream] ALERT: ${message}`, details);
  try {
    const { alertService } = await import("@/server/services/alert.service");
    if (alertService && typeof alertService.sendAlert === "function") {
      await alertService.sendAlert({
        severity: "critical",
        title: "Horizon stream paused",
        message,
        details,
      });
    }
  } catch (error) {
    logger.error("[horizon-stream] Failed to dispatch alert:", error);
  }
}

/**
 * Start streaming payments to the platform account
 * Automatically confirms contributions when USDC is received
 */
export async function startHorizonStream(onPayment?: PaymentHandler): Promise<void> {
  if (streamCloser) {
    logger.warn("[horizon-stream] Stream already running");
    return;
  }

  if (streamPaused) {
    logger.warn("[horizon-stream] Stream is paused after repeated failures; refusing to start");
    return;
  }

  activeOnPayment = onPayment;

  const keypair = Keypair.fromSecret(serverConfig.stellar.serverSecretKey);
  const platformAccount = keypair.publicKey();

  // Resume from the last processed cursor so missed events are replayed
  const cursor = lastCursor ?? "now";

  logger.info(`[horizon-stream] Starting payment stream for ${platformAccount}`, { cursor });

  // Stream payments to the platform account
  const paymentsStream = (horizonServer
    .payments() as any)
    .forAccount(platformAccount)
    .cursor(cursor)
    .stream({
      onmessage: async (payment: any) => {
        try {
          // Track the cursor for every event so reconnects can replay missed events
          if (payment && typeof payment.paging_token === "string") {
            lastCursor = payment.paging_token;
          }

          // A successful message means the connection is healthy again
          if (consecutiveFailures > 0) {
            logger.info("[horizon-stream] Reconnect succeeded; resetting backoff state");
            consecutiveFailures = 0;
          }

          // Only process payment operations (not path payments or other types)
          if (payment.type !== "payment") return;

          const paymentOp = payment as Horizon.ServerApi.PaymentOperationRecord;

          // Only process USDC payments
          if (
            paymentOp.asset_type === "native" ||
            paymentOp.asset_code !== USDC.code ||
            paymentOp.asset_issuer !== USDC.issuer
          ) {
            return;
          }

          // Only process incoming payments (to platform account)
          if (paymentOp.to !== platformAccount) return;

          logger.info(`[horizon-stream] Received USDC payment:`, {
            from: paymentOp.from,
            amount: paymentOp.amount,
            txHash: paymentOp.transaction_hash,
          });

          // Call custom handler if provided
          if (onPayment) {
            await onPayment(paymentOp);
          }

          // Auto-confirm contribution if this payment matches a pending contribution
          await autoConfirmContribution(paymentOp);
        } catch (error) {
          logger.error("[horizon-stream] Error processing payment:", error);
        }
      },
      onerror: (error: any) => {
        logger.error("[horizon-stream] Stream error:", error);

        // Tear down the current stream before scheduling a reconnect
        if (streamCloser) {
          try {
            streamCloser();
          } catch (closeError) {
            logger.error("[horizon-stream] Error closing stream:", closeError);
          }
          streamCloser = null;
        }

        consecutiveFailures += 1;

        if (consecutiveFailures >= MAX_CONSECUTIVE_FAILURES) {
          streamPaused = true;
          logger.error(
            `[horizon-stream] Reached ${consecutiveFailures} consecutive failures; pausing stream`
          );
          void fireStreamAlert(
            `Horizon stream paused after ${consecutiveFailures} consecutive failures`,
            { consecutiveFailures, lastCursor }
          );
          return;
        }

        const delayMs = computeBackoffMs(consecutiveFailures);
        logger.warn(
          `[horizon-stream] Reconnect attempt ${consecutiveFailures} scheduled in ${delayMs}ms`
        );

        if (reconnectTimer) {
          clearTimeout(reconnectTimer);
        }

        reconnectTimer = setTimeout(() => {
          reconnectTimer = null;
          logger.info("[horizon-stream] Attempting to reconnect...", {
            attempt: consecutiveFailures,
            cursor: lastCursor,
          });
          void startHorizonStream(activeOnPayment);
        }, delayMs);
      },
    });

  streamCloser = () => paymentsStream();
}

/**
 * Stop the Horizon payment stream
 */
export function stopHorizonStream(): void {
  if (reconnectTimer) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }
  if (streamCloser) {
    logger.info("[horizon-stream] Stopping payment stream");
    streamCloser();
    streamCloser = null;
  }
}

/**
 * Resume a paused stream (e.g. after operator intervention)
 */
export function resumeHorizonStream(): void {
  if (!streamPaused) return;
  streamPaused = false;
  consecutiveFailures = 0;
  logger.info("[horizon-stream] Resuming paused stream");
  void startHorizonStream(activeOnPayment);
}

/**
 * Auto-confirm a contribution when matching USDC payment is received
 * Matches based on amount and timing
 */
async function autoConfirmContribution(payment: Horizon.ServerApi.PaymentOperationRecord): Promise<void> {
  const amountUsdc = payment.amount;
  const txHash = payment.transaction_hash;
  const senderAddress = payment.from;

  // Find pending contributions that match this payment amount
  // Look for contributions created in the last 30 minutes
  const { rows } = await query<{
    id: string;
    circle_id: string;
    member_id: string;
    user_id: string;
    stellar_public_key: string;
  }>(
    `SELECT c.id, c.circle_id, c.member_id, m.user_id, u.stellar_public_key
     FROM contributions c
     JOIN members m ON m.id = c.member_id
     JOIN users u ON u.id = m.user_id
     WHERE c.status = 'pending'
       AND c.amount_usdc = $1
       AND c.created_at > NOW() - INTERVAL '30 minutes'
       AND u.stellar_public_key = $2
     ORDER BY c.created_at DESC
     LIMIT 1`,
    [amountUsdc, senderAddress]
  );

  if (rows.length === 0) {
    logger.info(
      `[horizon-stream] No matching pending contribution found for ${amountUsdc} USDC from ${senderAddress}`
    );
    return;
  }

  const contribution = rows[0];

  // Update contribution status to confirmed
  await query(
    `UPDATE contributions
     SET status = 'confirmed', tx_hash = $1
     WHERE id = $2`,
    [txHash, contribution.id]
  );

  // Increment user's reputation score for on-time contribution
  const { incrementReputationOnContribution } = await import("./reputation.service");
  await incrementReputationOnContribution(contribution.user_id);

  logger.info(`[horizon-stream] Auto-confirmed contribution ${contribution.id}`);

  // Emit event for real-time updates (WebSocket broadcast)
  await broadcastContributionConfirmed(contribution.circle_id, contribution.member_id, txHash);
}

/**
 * Broadcast contribution confirmation to WebSocket clients
 */
async function broadcastContributionConfirmed(
  circleId: string,
  memberId: string,
  txHash: string
): Promise<void> {
  const { broadcastContributionConfirmed: broadcast } = await import("../websocket");
  broadcast(circleId, memberId, txHash);
}

/**
 * Get stream status
 */
export function getStreamStatus(): {
  running: boolean;
  paused: boolean;
  consecutiveFailures: number;
  lastCursor: string | null;
} {
  return {
    running: streamCloser !== null,
    paused: streamPaused,
    consecutiveFailures,
    lastCursor,
  };
}
