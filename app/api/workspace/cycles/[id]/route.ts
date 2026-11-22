import { NextRequest, NextResponse } from 'next/server';
import { getDb } from '@/lib/db/client';
import { requireApiUser } from '@/lib/auth/api-guard';

export async function PUT(request: NextRequest) {
  const auth = await requireApiUser(['admin', 'hr']);
  if (auth.response) return auth.response;

  try {
    const db = await getDb();
    const body = await request.json();
    const { status, name, starts_on, ends_on } = body;

    const { pathname } = new URL(request.url);
    const id = pathname.split('/').filter(Boolean).pop() || '';
    if (!id) {
      return NextResponse.json({ error: 'Cycle ID required' }, { status: 400 });
    }

    const updates: string[] = [];
    const values: any[] = [];

    if (status !== undefined) { updates.push('status = ?'); values.push(status); }
    if (name !== undefined) { updates.push('name = ?'); values.push(name); }
    if (starts_on !== undefined) { updates.push('start_date = ?'); values.push(starts_on); }
    if (ends_on !== undefined) { updates.push('end_date = ?'); values.push(ends_on); }

    if (updates.length === 0) {
      return NextResponse.json({ error: 'No updates provided' }, { status: 400 });
    }

    values.push(id);
    await db.run(`UPDATE performance_periods SET ${updates.join(', ')} WHERE period_id = ?`, ...values);

    const cycle = await db.get('SELECT * FROM performance_periods WHERE period_id = ?', id);
    return NextResponse.json({ cycle });
  } catch (error) {
    console.error('Update cycle error:', error);
    return NextResponse.json({ error: 'Failed to update cycle' }, { status: 500 });
  }
}

export async function DELETE(request: NextRequest) {
  const auth = await requireApiUser(['admin', 'hr']);
  if (auth.response) return auth.response;

  try {
    const db = await getDb();
    const { pathname } = new URL(request.url);
    const id = pathname.split('/').filter(Boolean).pop() || '';
    if (!id) {
      return NextResponse.json({ error: 'Cycle ID required' }, { status: 400 });
    }

    await db.run('DELETE FROM assessments WHERE period_id = ?', id);
    await db.run('DELETE FROM performance_periods WHERE period_id = ?', id);
    return NextResponse.json({ success: true });
  } catch (error) {
    console.error('Delete cycle error:', error);
    return NextResponse.json({ error: 'Failed to delete cycle' }, { status: 500 });
  }
}
