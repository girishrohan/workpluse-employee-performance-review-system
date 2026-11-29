import { NextRequest, NextResponse } from 'next/server';
import { requireApiUser } from '@/lib/auth/api-guard';
import { getDb } from '@/lib/db/client';

export async function PUT(request: NextRequest) {
  const auth = await requireApiUser(['admin', 'hr']);
  if (auth.response) return auth.response;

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
  const auth = await requireApiUser(['admin', 'hr']);
  if (auth.response) return auth.response;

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