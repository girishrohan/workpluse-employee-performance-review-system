import { NextRequest, NextResponse } from 'next/server';
import { requireApiUser } from '@/lib/auth/api-guard';
import { listNotifications, markNotificationRead, markAllNotificationsRead } from '@/lib/tasks/service';

export const dynamic = 'force-dynamic';

/**
 * Inbound task notifications.
 * - GET: list notifications for the signed-in user (most recent first).
 * - PATCH: mark a single notification as read (body: { notification_id }).
 * - DELETE: mark all notifications as read for the signed-in user.
 */
export async function GET(request: NextRequest) {
  const auth = await requireApiUser(['admin', 'hr', 'manager', 'employee']);
  if (auth.response) return auth.response;

  try {
    const { searchParams } = new URL(request.url);
    const unreadOnly = searchParams.get('unread_only') === '1';
    const limit = searchParams.get('limit')
      ? Number(searchParams.get('limit'))
      : 50;

    console.error(
      '[Notifications API] GET request trace:',
      JSON.stringify({
        session: { userId: auth.session.userId, email: auth.session.email, role: auth.session.role, employeeCode: auth.session.employeeCode },
        params: { unreadOnly, limit },
      })
    );

    const payload = await listNotifications(auth.session, {
      unreadOnly,
      limit,
    });
    return NextResponse.json(payload);
  } catch (error) {
    console.error('[Notifications API] Failed to list notifications:', error);
    return NextResponse.json(
      { error: 'We could not load your notifications.' },
      { status: 500 }
    );
  }
}

export async function PATCH(request: NextRequest) {
  const auth = await requireApiUser(['admin', 'hr', 'manager', 'employee']);
  if (auth.response) return auth.response;

  try {
    const body = await request.json().catch(() => ({}));
    const notificationId = body?.notification_id;
    const markAll = body?.mark_all === true;

    if (markAll) {
      const result = await markAllNotificationsRead(auth.session);
      if (result.error) {
        return NextResponse.json({ error: result.error }, { status: result.status });
      }
      return NextResponse.json({ ok: true });
    }

    if (!notificationId) {
      return NextResponse.json(
        { error: 'notification_id is required.' },
        { status: 400 }
      );
    }

    const result = await markNotificationRead(auth.session, notificationId);
    if (result.error) {
      return NextResponse.json({ error: result.error }, { status: result.status });
    }
    return NextResponse.json({ ok: true });
  } catch (error) {
    console.error('[Notifications API] Failed to mark notification read:', error);
    return NextResponse.json(
      { error: 'We could not mark the notification as read.' },
      { status: 500 }
    );
  }
}
