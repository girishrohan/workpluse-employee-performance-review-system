import { NextResponse } from 'next/server';
import { requireApiUser } from '@/lib/auth/api-guard';

export async function GET() {
  const auth = await requireApiUser();
  if (auth.response) return auth.response;

  const { session } = auth;
  return NextResponse.json({
    user: {
      id: session.userId,
      email: session.email,
      role: session.role,
      full_name: session.fullName,
      employee_code: session.employeeCode,
    },
  });
}
