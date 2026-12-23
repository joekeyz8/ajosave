import { NextRequest, NextResponse } from "next/server";
import {
  hardDeleteExpiredCircles,
  CIRCLE_RESTORE_WINDOW_DAYS,
} from "@/server/services/circle.service";
import { notifyCircleCancelled } from "@/server/services/notification.service";
import { verifyCronSecret } from "@/lib/cron-auth";
import type { ApiResponse } from "@/types";

/**
 * GET /api/cron/purge-deleted-circles
 *
 * Hard-deletes circles that were soft-deleted more than 30 days ago
 * (CIRCLE_RESTORE_WINDOW_DAYS), then notifies their members. Members are
 * notified only after the delete commits.
 *
 * The retention window is fixed by policy and is not a request parameter.
 * Scheduled as a daily cron job.
 *
 * Authentication: HMAC-SHA256 signed request via verifyCronSecret.
 * See src/lib/cron-auth.ts for signing instructions.
 */
export async function GET(req: NextRequest): Promise<NextResponse> {
  const unauth = await verifyCronSecret(req);
  if (unauth) return unauth;

  try {
    const purged = await hardDeleteExpiredCircles(CIRCLE_RESTORE_WINDOW_DAYS);

    const notifications = purged.flatMap((circle) =>
      circle.memberUserIds.map((userId) =>
        notifyCircleCancelled(userId, circle.name, null)
      )
    );
    const results = await Promise.allSettled(notifications);
    const notifyFailures = results.filter((r) => r.status === "rejected").length;
    if (notifyFailures > 0) {
      console.error(`[purge-deleted-circles] ${notifyFailures} member notifications failed`);
    }

    return NextResponse.json<
      ApiResponse<{ purgedCount: number; notifyFailures: number; retentionDays: number }>
    >(
      {
        success: true,
        data: {
          purgedCount: purged.length,
          notifyFailures,
          retentionDays: CIRCLE_RESTORE_WINDOW_DAYS,
        },
      },
      { status: 200 }
    );
  } catch (error) {
    console.error("[purge-deleted-circles] Error:", error);
    return NextResponse.json<ApiResponse<never>>(
      { success: false, error: "Failed to purge deleted circles" },
      { status: 500 }
    );
  }
}
