import 'server-only';
import { NextResponse } from 'next/server';
import { AttendanceError } from './service';

/** Convert service-layer failures into consistent JSON error responses. */
export function attendanceErrorResponse(error: unknown): NextResponse {
  console.error("Attendance API Error:", error);

  if (error instanceof AttendanceError) {
    return NextResponse.json(
      { error: error.message, code: error.code },
      { status: error.status }
    );
  }

  return NextResponse.json(
    { error: 'Something went wrong while updating attendance. Please try again.', code: 'SERVER_ERROR' },
    { status: 500 }
  );
}
