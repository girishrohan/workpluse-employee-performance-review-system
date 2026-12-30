import { NextRequest, NextResponse } from 'next/server';
import { requireApiUser } from '@/lib/auth/api-guard';
import {
  listNotifications,
  markAllNotificationsRead,
  markNotificationRead,
} from '@/lib/tasks/service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const ALL_ROLES = ['super_admin', 'admin', 'hr', 'manager', 'employee'] as const;

export async function GET(request: NextRequest) {
  const auth = await requireApiUser(ALL_ROLES);
  if (auth.response) return auth.response;

  try {
    const { searchParams } = new URL(request.url);
    const unreadParam = (searchParams.get('unread_only') ?? '').trim().toLowerCase();
    const unreadOnly = unreadParam === '1' || unreadParam === 'true';
    const rawLimit = Number(searchParams.get('limit') ?? 20);
    const limit = Number.isFinite(rawLimit) ? Math.min(100, Math.max(1, Math.floor(rawLimit))) : 20;

    const payload = await listNotifications(auth.session, { unreadOnly, limit });
    return NextResponse.json(payload, {
      headers: { 'Cache-Control': 'no-store' },
    });
  } catch (error) {
    console.error('[Notifications API] Failed to list notifications:', error);
    return NextResponse.json(
      { error: 'We could not load notifications right now.' },
      { status: 500, headers: { 'Cache-Control': 'no-store' } }
    );
  }
}

export async function PATCH(request: NextRequest) {
  const auth = await requireApiUser(ALL_ROLES);
  if (auth.response) return auth.response;

  try {
    const body = await request.json().catch(() => ({}));
    if (body?.mark_all === true) {
      const result = await markAllNotificationsRead(auth.session);
      if (result.error) {
        return NextResponse.json({ error: result.error }, { status: result.status });
      }
      const updated = await listNotifications(auth.session, { unreadOnly: true, limit: 20 });
      return NextResponse.json(
        { success: true, unreadCount: updated.unreadCount },
        { headers: { 'Cache-Control': 'no-store' } }
      );
    }

    const notificationId = String(body?.notification_id ?? body?.id ?? '').trim();
    if (!notificationId) {
      return NextResponse.json(
        { error: 'Provide notification_id or mark_all: true.' },
        { status: 400 }
      );
    }

    const result = await markNotificationRead(auth.session, notificationId);
    if (result.error) {
      return NextResponse.json({ error: result.error }, { status: result.status });
    }
    const updated = await listNotifications(auth.session, { unreadOnly: true, limit: 20 });
    return NextResponse.json(
      { success: true, unreadCount: updated.unreadCount },
      { headers: { 'Cache-Control': 'no-store' } }
    );
  } catch (error) {
    console.error('[Notifications API] Failed to update notifications:', error);
    return NextResponse.json(
      { error: 'We could not update notifications right now.' },
      { status: 500, headers: { 'Cache-Control': 'no-store' } }
    );
  }
}
