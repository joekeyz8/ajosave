import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { restoreCircle } from "@/server/services/circle.service";
import { logAuditAction } from "@/server/services/audit.service";
import { withAdminAuth, withErrorHandler } from "@/server/middleware";
import type { ApiResponse } from "@/types";

const ERROR_STATUS: Record<string, number> = {
  "Circle not found": 404,
  "Circle is not deleted": 409,
  "Restore window has expired": 409,
};

/**
 * POST /api/admin/circles/[id]/restore
 *
 * Restores a soft-deleted circle, along with the member and contribution rows
 * removed by the same delete. Allowed only within the 30-day recovery window.
 */
export const POST = withErrorHandler(
  withAdminAuth(async (req: NextRequest, ctx: unknown) => {
    const { params } = ctx as { params: { id: string } };

    const session = await getServerSession(authOptions);
    const actorId = (session!.user as { id: string }).id;

    try {
      const circle = await restoreCircle(params.id);

      await logAuditAction(actorId, "RESTORE_CIRCLE", "CIRCLE", params.id, {
        details: { name: circle.name },
        ipAddress: req.headers.get("x-forwarded-for")?.split(",")[0].trim() ?? undefined,
        userAgent: req.headers.get("user-agent") ?? undefined,
      });

      return NextResponse.json<ApiResponse<{ id: string }>>({
        success: true,
        data: { id: circle.id },
      });
    } catch (err) {
      const status = ERROR_STATUS[(err as Error).message];
      if (status) {
        return NextResponse.json<ApiResponse<never>>(
          { success: false, error: (err as Error).message },
          { status }
        );
      }
      throw err;
    }
  })
);
