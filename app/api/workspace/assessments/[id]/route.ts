import { NextRequest, NextResponse } from 'next/server';
import { open, type Database } from 'sqlite';
import sqlite3 from 'sqlite3';
import { join, resolve } from 'path';

let dbInstance: Database | null = null;

async function getDb(): Promise<Database> {
  if (dbInstance) return dbInstance;
  
  const dbPath = process.env.DATABASE_PATH 
    ? resolve(process.env.DATABASE_PATH)
    : join(process.cwd(), 'data', 'workpulse.db');
  
  dbInstance = await open({
    filename: dbPath,
    driver: sqlite3.Database
  });
  
  return dbInstance;
}

export async function PUT(request: NextRequest) {
  try {
    const db = await getDb();
    
    const body = await request.json();
    const { employee_id, cycle_id, reviewer, overall_score, feedback } = body;
    
    // Get ID from URL
    const { pathname } = new URL(request.url);
    const id = pathname.split('/').filter(Boolean).pop() || '';
    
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
    const db = await getDb();
    
    // Get ID from URL
    const { pathname } = new URL(request.url);
    const id = pathname.split('/').filter(Boolean).pop() || '';
    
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