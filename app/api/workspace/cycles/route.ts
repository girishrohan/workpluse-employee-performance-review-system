import { NextRequest, NextResponse } from 'next/server';
import { randomUUID } from 'crypto';
import { getDb, type Database } from '@/lib/db/client';
import { requireApiUser } from '@/lib/auth/api-guard';

// Ensure performance_periods table exists
async function ensureTable(db: Database) {
  await db.run(`
    CREATE TABLE IF NOT EXISTS performance_periods (
      period_id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      start_date TEXT NOT NULL,
      end_date TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'Draft',
      created_at TEXT DEFAULT CURRENT_TIMESTAMP
    )
  `);
}

export async function GET(request: NextRequest) {
  try {
    const auth = await requireApiUser(['admin', 'hr', 'manager', 'employee']);
    if (auth.response) return auth.response;

    const db = await getDb();
    await ensureTable(db);
    
    const cycles = await db.all(`
      SELECT 
        period_id as id,
        name,
        start_date as starts_on,
        end_date as ends_on,
        status,
        created_at
      FROM performance_periods
      ORDER BY start_date DESC
    `);
    
    return NextResponse.json({ cycles });
  } catch (error) {
    console.error('Get cycles error:', error);
    return NextResponse.json({ error: 'Failed to get cycles' }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  try {
    const auth = await requireApiUser(['admin', 'hr']);
    if (auth.response) return auth.response;

    const db = await getDb();
    await ensureTable(db);
    
    const body = await request.json();
    const { name, starts_on, ends_on, status } = body;
    
    if (!name || !starts_on || !ends_on) {
      return NextResponse.json({ error: 'Missing required fields' }, { status: 400 });
    }
    
    const id = randomUUID();
    const createdAt = new Date().toISOString();
    
    await db.run(`
      INSERT INTO performance_periods (period_id, name, start_date, end_date, status, created_at)
      VALUES (?, ?, ?, ?, ?, ?)
    `, id, name, starts_on, ends_on, status || 'Draft', createdAt);
    
    const cycle = await db.get('SELECT * FROM performance_periods WHERE period_id = ?', id);
    return NextResponse.json({ cycle }, { status: 201 });
  } catch (error) {
    console.error('Create cycle error:', error);
    return NextResponse.json({ error: 'Failed to create cycle' }, { status: 500 });
  }
}

export async function PUT(request: NextRequest) {
  try {
    const auth = await requireApiUser(['admin', 'hr']);
    if (auth.response) return auth.response;

    const db = await getDb();
    await ensureTable(db);
    
    const body = await request.json();
    const { id, status, name, starts_on, ends_on } = body;
    
    if (!id) {
      return NextResponse.json({ error: 'Cycle ID required' }, { status: 400 });
    }
    
    const updates: string[] = [];
    const values: any[] = [];
    
    if (status !== undefined) {
      updates.push('status = ?');
      values.push(status);
    }
    if (name !== undefined) {
      updates.push('name = ?');
      values.push(name);
    }
    if (starts_on !== undefined) {
      updates.push('start_date = ?');
      values.push(starts_on);
    }
    if (ends_on !== undefined) {
      updates.push('end_date = ?');
      values.push(ends_on);
    }
    
    if (updates.length === 0) {
      return NextResponse.json({ error: 'No updates provided' }, { status: 400 });
    }
    
    values.push(id);
    await db.run(
      `UPDATE performance_periods SET ${updates.join(', ')} WHERE period_id = ?`,
      ...values
    );
    
    const cycle = await db.get('SELECT * FROM performance_periods WHERE period_id = ?', id);
    return NextResponse.json({ cycle });
  } catch (error) {
    console.error('Update cycle error:', error);
    return NextResponse.json({ error: 'Failed to update cycle' }, { status: 500 });
  }
}

export async function DELETE(request: NextRequest) {
  try {
    const auth = await requireApiUser(['admin', 'hr']);
    if (auth.response) return auth.response;

    const db = await getDb();
    await ensureTable(db);
    
    const { searchParams } = new URL(request.url);
    const id = searchParams.get('id');
    
    if (!id) {
      return NextResponse.json({ error: 'Cycle ID required' }, { status: 400 });
    }
    
    // Delete cycle and its assessments
    await db.run('DELETE FROM assessments WHERE period_id = ?', id);
    await db.run('DELETE FROM performance_periods WHERE period_id = ?', id);
    
    return NextResponse.json({ success: true });
  } catch (error) {
    console.error('Delete cycle error:', error);
    return NextResponse.json({ error: 'Failed to delete cycle' }, { status: 500 });
  }
}