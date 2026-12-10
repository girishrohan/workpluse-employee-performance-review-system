import { NextRequest, NextResponse } from 'next/server';
import { requireApiUser } from '@/lib/auth/api-guard';
import { listAuditLogs } from '@/lib/audit/log';

export async function GET(request: NextRequest) {
  const auth = await requireApiUser(['super_admin', 'admin']);
  if (auth.response) return auth.response;

  try {
    const { searchParams } = new URL(request.url);
    const limit = Number(searchParams.get('limit') ?? '100');
    const logs = await listAuditLogs(Number.isFinite(limit) ? limit : 100);
    return NextResponse.json({ logs });
  } catch (error) {
    console.error('[Audit Logs API] Failed to list logs:', error);
    return NextResponse.json(
      { error: 'We could not load audit logs.', code: 'AUDIT_LOGS_LOAD_FAILED' },
      { status: 500 }
    );
  }
}
