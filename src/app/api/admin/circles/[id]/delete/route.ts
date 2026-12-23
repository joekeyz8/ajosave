import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { z } from "zod";
import { authOptions } from "@/lib/auth";
import { adminSoftDeleteCircle } from "@/server/services/circle.service";
import { logAuditAction } from "@/server/services/audit.service";
import { withAdminAuth, withErrorHandler } from "@/server/middleware";
import type { ApiResponse } from "@/types";

const Schema = z.object({
  reason: z.string().trim().min(3).max(500),
});

const ERROR_STATUS: Record<string, number> = {
  "Circle not found": 404,
  "Circle is already deleted": 409,
};

/**
 * POST /api/admin/circles/[id]/delete
 *
 * Soft-deletes a circle with a required reason. The circle can be restored
 * for 30 days (POST /api/admin/circles/[id]/restore) before the purge cron
 * removes it.
 */
export const POST = withErrorHandler(
  withAdminAuth(async (req: NextRequest, ctx: unknown) => {
    const { params } = ctx as { params: { id: string } };
    const parsed = Schema.safeParse(await req.json().catch(() => null));
    if (!parsed.success) {
      return NextResponse.json<ApiResponse<never>>(
        { success: false, error: "A reason of 3 to 500 characters is required" },
        { status: 400 }
      );
    }

    const session = await getServerSession(authOptions);
    const actorId = (session!.user as { id: string }).id;

    try {
      const circle = await adminSoftDeleteCircle(params.id);

      await logAuditAction(actorId, "DELETE_CIRCLE", "CIRCLE", params.id, {
        details: { reason: parsed.data.reason, name: circle.name, deletedAt: circle.deletedAt },
        ipAddress: req.headers.get("x-forwarded-for")?.split(",")[0].trim() ?? undefined,
        userAgent: req.headers.get("user-agent") ?? undefined,
      });

      return NextResponse.json<ApiResponse<{ id: string; deletedAt: Date }>>({
        success: true,
        data: { id: circle.id, deletedAt: circle.deletedAt },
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
