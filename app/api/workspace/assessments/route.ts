import { NextRequest, NextResponse } from 'next/server';
import { randomUUID } from 'crypto';
import { getDb, type Database } from '@/lib/db/client';
import { requireApiUser } from '@/lib/auth/api-guard';
import { getDataScope, employeeScopeSql } from '@/lib/auth/scope';

// Ensure assessments table exists
async function ensureTable(db: Database) {
  await db.run(`
    CREATE TABLE IF NOT EXISTS assessments (
      assessment_id TEXT PRIMARY KEY,
      employee_id TEXT NOT NULL,
      period_id TEXT NOT NULL,
      reviewer TEXT NOT NULL,
      overall_score REAL NOT NULL,
      comments TEXT,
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

    const scope = await getDataScope(auth.session);
    const assessmentScope = employeeScopeSql(scope);

    const assessments = await db.all(`
      SELECT
        assessment_id as id,
        employee_id,
        period_id as cycle_id,
        reviewer,
        overall_score,
        comments as feedback,
        created_at
      FROM assessments
      ${assessmentScope.clause}
      ORDER BY created_at DESC
    `, ...assessmentScope.args);

    return NextResponse.json({ assessments });
  } catch (error) {
    console.error('Get assessments error:', error);
    return NextResponse.json({ error: 'Failed to get assessments' }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  try {
    const auth = await requireApiUser(['admin', 'hr']);
    if (auth.response) return auth.response;

    const db = await getDb();
    await ensureTable(db);
    
    const body = await request.json();
    const { employee_id, cycle_id, reviewer, overall_score, feedback } = body;
    
    if (!employee_id || !cycle_id || !reviewer) {
      return NextResponse.json({ error: 'Missing required fields' }, { status: 400 });
    }
    
    const id = randomUUID();
    const createdAt = new Date().toISOString();
    
    await db.run(`
      INSERT INTO assessments (assessment_id, employee_id, period_id, reviewer, overall_score, comments, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `, id, employee_id, cycle_id, reviewer, overall_score, feedback, createdAt);
    
    const assessment = await db.get('SELECT * FROM assessments WHERE assessment_id = ?', id);
    return NextResponse.json({ assessment }, { status: 201 });
  } catch (error) {
    console.error('Create assessment error:', error);
    return NextResponse.json({ error: 'Failed to create assessment' }, { status: 500 });
  }
}

export async function PUT(request: NextRequest) {
  try {
    const auth = await requireApiUser(['admin', 'hr']);
    if (auth.response) return auth.response;

    const db = await getDb();
    await ensureTable(db);
    
    const body = await request.json();
    const { id, employee_id, cycle_id, reviewer, overall_score, feedback } = body;
    
    if (!id) {
      return NextResponse.json({ error: 'Assessment ID required' }, { status: 400 });
    }
    
    await db.run(`
      UPDATE assessments 
      SET employee_id = ?, period_id = ?, reviewer = ?, overall_score = ?, comments = ?
      WHERE assessment_id = ?
    `, employee_id, cycle_id, reviewer, overall_score, feedback, id);
    
    const assessment = await db.get('SELECT * FROM assessments WHERE assessment_id = ?', id);
    return NextResponse.json({ assessment });
  } catch (error) {
    console.error('Update assessment error:', error);
    return NextResponse.json({ error: 'Failed to update assessment' }, { status: 500 });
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
      return NextResponse.json({ error: 'Assessment ID required' }, { status: 400 });
    }
    
    await db.run('DELETE FROM assessments WHERE assessment_id = ?', id);
    
    return NextResponse.json({ success: true });
  } catch (error) {
    console.error('Delete assessment error:', error);
    return NextResponse.json({ error: 'Failed to delete assessment' }, { status: 500 });
  }
}