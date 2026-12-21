import { NextRequest, NextResponse } from "next/server";

export async function GET(req: NextRequest) {
  const url = new URL(req.url);
  const newUrl = url.pathname.replace('/api/circles', '/api/v1/circles');
  
  return NextResponse.redirect(new URL(newUrl + url.search, url.origin), {
    status: 301,
    headers: {
      'X-API-Deprecated': 'true',
      'X-API-Deprecation-Info': 'This endpoint is deprecated. Use /api/v1/circles instead.',
    }
  });
}

export async function POST(req: NextRequest) {
  const url = new URL(req.url);
  const newUrl = url.pathname.replace('/api/circles', '/api/v1/circles');
  
  return NextResponse.redirect(new URL(newUrl, url.origin), {
    status: 308, // Preserve POST method
    headers: {
      'X-API-Deprecated': 'true',
      'X-API-Deprecation-Info': 'This endpoint is deprecated. Use /api/v1/circles instead.',
    }
  });
}

// Pause / resume action handling for circles.
// Supports POST /api/circles/[id]/pause and POST /api/circles/[id]/resume
// (and the equivalent /api/v1/circles/[id]/pause|resume paths).
export async function PATCH(req: NextRequest) {
  const url = new URL(req.url);
  const match = url.pathname.match(/^\/api(?:\/v1)?\/circles\/([^/]+)\/(pause|resume)\/?$/);

  if (!match) {
    return NextResponse.json(
      { error: 'Not found' },
      { status: 404 }
    );
  }

  const [, circleId, action] = match;

  // Validate admin authorization.
  const { getServerSession } = await import('next-auth');
  const { authOptions } = await import('@/lib/auth');
  const session = await getServerSession(authOptions);

  if (!session?.user?.id) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const { circleService } = await import('@/services/circle.service');
  const isAdmin = await circleService.isCircleAdmin(circleId, session.user.id);

  if (!isAdmin) {
    return NextResponse.json(
      { error: 'Forbidden: admin access required' },
      { status: 403 }
    );
  }

  let body: { reason?: string; reasonCategory?: string; note?: string } = {};
  try {
    body = await req.json();
  } catch {
    body = {};
  }

  const { notificationService } = await import('@/services/notification.service');

  if (action === 'pause') {
    const reason = (body.reason ?? body.reasonCategory ?? '').trim();
    const note = (body.note ?? '').trim();

    if (!reason) {
      return NextResponse.json(
        { error: 'A reason is required to pause a circle' },
        { status: 400 }
      );
    }

    const circle = await circleService.pauseCircle(circleId, {
      reason,
      note: note || undefined,
      pausedBy: session.user.id,
    });

    const members = await circleService.getCircleMembers(circleId);
    const reasonText = note ? `${reason} — ${note}` : reason;

    await Promise.all(
      members.map((member: { userId: string }) =>
        notificationService.notifyUser(member.userId, {
          type: 'CIRCLE_PAUSED',
          title: 'Circle paused',
          message: `Your circle has been paused by an admin. Reason: ${reasonText}`,
          data: { circleId, reason, note: note || undefined },
        })
      )
    );

    return NextResponse.json({ circle }, { status: 200 });
  }

  // action === 'resume'
  const circle = await circleService.resumeCircle(circleId, {
    resumedBy: session.user.id,
  });

  const members = await circleService.getCircleMembers(circleId);

  await Promise.all(
    members.map((member: { userId: string }) =>
      notificationService.notifyUser(member.userId, {
        type: 'CIRCLE_RESUMED',
        title: 'Circle resumed',
        message: 'Your circle has been resumed by an admin and is active again.',
        data: { circleId },
      })
    )
  );

  return NextResponse.json({ circle }, { status: 200 });
}