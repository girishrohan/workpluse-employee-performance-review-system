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
    const { status, name, starts_on, ends_on } = body;
    
    // Get ID from URL
    const { pathname } = new URL(request.url);
    const id = pathname.split('/').filter(Boolean).pop() || '';
    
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
    const db = await getDb();
    
    // Get ID from URL
    const { pathname } = new URL(request.url);
    const id = pathname.split('/').filter(Boolean).pop() || '';
    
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