import { NextResponse } from 'next/server';
import { ensureSampleData, getDb } from '@/lib/db/client';
import { requireApiUser } from '@/lib/auth/api-guard';

export async function POST() {
  try {
    const auth = await requireApiUser(['admin']);
    if (auth.response) return auth.response;

    await ensureSampleData(await getDb());
    return NextResponse.json({
      success: true,
      message: 'Sample data restored successfully',
    });
  } catch (error) {
    console.error('Seed error:', error);
    return NextResponse.json(
      { error: 'Failed to seed database', details: String(error) },
      { status: 500 }
    );
  }
}
