import { NextRequest, NextResponse } from 'next/server';
import { requireApiUser } from '@/lib/auth/api-guard';
import { setSession } from '@/lib/auth/session';
import { updateUser } from '@/lib/auth/user';

export async function PATCH(request: NextRequest) {
  const auth = await requireApiUser();
  if (auth.response) return auth.response;
  const { session } = auth;

  let body: any;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: 'The profile request was malformed. Please try again.', code: 'INVALID_JSON' },
      { status: 400 }
    );
  }

  const fullName = typeof body?.fullName === 'string' ? body.fullName.trim() : '';
  if (!fullName || fullName.length > 120) {
    return NextResponse.json(
      { error: 'Your name must be between 1 and 120 characters.', code: 'INVALID_NAME' },
      { status: 400 }
    );
  }

  try {
    await updateUser(session.userId, { full_name: fullName });

    // Keep the signed session in sync so the shell reflects the new name.
    try {
      await setSession({ ...session, fullName });
    } catch (sessionError) {
      console.warn('[Profile API] Could not refresh the session name:', sessionError);
    }

    return NextResponse.json({
      success: true,
      user: {
        id: session.userId,
        email: session.email,
        role: session.role,
        full_name: fullName,
      },
    });
  } catch (error) {
    console.error('[Profile API] Failed to update profile:', error);
    return NextResponse.json(
      { error: 'We could not update your profile right now.', code: 'PROFILE_UPDATE_FAILED' },
      { status: 500 }
    );
  }
}
