import { NextRequest, NextResponse } from 'next/server';
import { randomUUID } from 'crypto';
import { getDb, type Database } from '@/lib/db/client';
import { requireApiUser } from '@/lib/auth/api-guard';
import { ensureReviewsReady, saveCycleConfig, getCycleConfig } from '@/lib/reviews/repo';
import { defaultConfig, normalizeConfig, toJson } from '@/lib/reviews/service';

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

export async function GET() {
  try {
    const auth = await requireApiUser(['admin', 'hr', 'manager', 'employee']);
    if (auth.response) return auth.response;

    const db = await getDb();
    await ensureTable(db);
    await ensureReviewsReady(db);
    
    const rows = await db.all<any[]>(`
      SELECT 
        period_id as id,
        name,
        start_date as starts_on,
        end_date as ends_on,
        status,
        cycle_type,
        template_id,
        config_json,
        created_at
      FROM performance_periods
      ORDER BY start_date DESC
    `);
    const cycles = rows.map((r) => ({
      ...r,
      config: (() => { try { return r.config_json ? JSON.parse(r.config_json) : null; } catch { return null; } })(),
    }));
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
    await ensureReviewsReady(db);
    
    const body = await request.json();
    const { name, starts_on, ends_on, status, config } = body;
    
    if (!name || !starts_on || !ends_on) {
      return NextResponse.json({ error: 'Missing required fields' }, { status: 400 });
    }
    if (String(ends_on) < String(starts_on)) {
      return NextResponse.json({ error: 'The end date must be on or after the start date.' }, { status: 400 });
    }
    
    const cols = await db.all<{ name: string; type: string }[]>('PRAGMA table_info(performance_periods)');
    const periodIdCol = cols.find((c) => c.name === 'period_id');
    const isIntegerPk = /^INT/i.test(String(periodIdCol?.type ?? ''));
    const createdAt = new Date().toISOString();
    const normalized = normalizeConfig(config ?? defaultConfig());

    let id: string;
    if (isIntegerPk) {
      const res = await db.run(`
        INSERT INTO performance_periods (name, start_date, end_date, status, cycle_type, template_id, config_json, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `, name, starts_on, ends_on, status || 'Draft', normalized.cycle_type, normalized.template_id, toJson(normalized), createdAt);
      id = String(res.lastID);
    } else {
      id = randomUUID();
      await db.run(`
        INSERT INTO performance_periods (period_id, name, start_date, end_date, status, cycle_type, template_id, config_json, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `, id, name, starts_on, ends_on, status || 'Draft', normalized.cycle_type, normalized.template_id, toJson(normalized), createdAt);
    }

    const cycle = await db.get<any>('SELECT period_id as id, name, start_date as starts_on, end_date as ends_on, status, cycle_type, template_id, config_json, created_at FROM performance_periods WHERE CAST(period_id AS TEXT) = CAST(? AS TEXT)', id);
    return NextResponse.json({ cycle: { ...cycle, id: String(cycle.id), config: normalized } }, { status: 201 });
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
    await ensureReviewsReady(db);
    
    const body = await request.json();
    const { id, status, name, starts_on, ends_on, config } = body;
    
    if (!id) {
      return NextResponse.json({ error: 'Cycle ID required' }, { status: 400 });
    }
    
    const updates: string[] = [];
    const values: any[] = [];
    
    if (status !== undefined) { updates.push('status = ?'); values.push(status); }
    if (name !== undefined) { updates.push('name = ?'); values.push(name); }
    if (starts_on !== undefined) { updates.push('start_date = ?'); values.push(starts_on); }
    if (ends_on !== undefined) { updates.push('end_date = ?'); values.push(ends_on); }
    if (config !== undefined) {
      const normalized = normalizeConfig(config);
      updates.push('config_json = ?'); values.push(toJson(normalized));
      updates.push('cycle_type = ?'); values.push(normalized.cycle_type);
      updates.push('template_id = ?'); values.push(normalized.template_id);
    }
    
    if (updates.length === 0) {
      return NextResponse.json({ error: 'No updates provided' }, { status: 400 });
    }
    
    values.push(id);
    await db.run(
      `UPDATE performance_periods SET ${updates.join(', ')} WHERE period_id = ?`,
      ...values
    );
    
    const row = await db.get<any>('SELECT period_id as id, name, start_date as starts_on, end_date as ends_on, status, cycle_type, template_id, config_json, created_at FROM performance_periods WHERE period_id = ?', id);
    const cycle = row ? { ...row, config: row.config_json ? JSON.parse(String(row.config_json)) : null } : row;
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
    await ensureReviewsReady(db);
    
    const { searchParams } = new URL(request.url);
    const id = searchParams.get('id');
    
    if (!id) {
      return NextResponse.json({ error: 'Cycle ID required' }, { status: 400 });
    }
    
    // Delete cycle and its assessments/participants
    await db.run('DELETE FROM assessments WHERE period_id = ?', id);
    await db.run('DELETE FROM review_entries WHERE cycle_id = ?', id);
    await db.run('DELETE FROM review_peer_feedback WHERE cycle_id = ?', id);
    await db.run('DELETE FROM review_participants WHERE cycle_id = ?', id);
    await db.run('DELETE FROM review_audit_log WHERE cycle_id = ?', id);
    await db.run('DELETE FROM performance_periods WHERE period_id = ?', id);
    
    return NextResponse.json({ success: true });
  } catch (error) {
    console.error('Delete cycle error:', error);
    return NextResponse.json({ error: 'Failed to delete cycle' }, { status: 500 });
  }
}

