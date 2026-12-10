import { NextRequest, NextResponse } from 'next/server';
import { requireApiUser } from '@/lib/auth/api-guard';
import { getUserById, updateUserPassword } from '@/lib/auth/user';
import { hashPassword, validatePasswordStrength, verifyPassword } from '@/lib/auth/password';
import { loadSystemSettings } from '@/lib/system/settings';
import { buildSessionPayload, setSession } from '@/lib/auth/session';

export async function POST(request: NextRequest) {
  const auth = await requireApiUser();
  if (auth.response) return auth.response;
  const { session } = auth;

  let body: any;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: 'The password request was malformed. Please try again.', code: 'INVALID_JSON' },
      { status: 400 }
    );
  }

  const currentPassword = typeof body?.currentPassword === 'string' ? body.currentPassword : '';
  const newPassword = typeof body?.newPassword === 'string' ? body.newPassword : '';

  if (!currentPassword || !newPassword) {
    return NextResponse.json(
      { error: 'Enter your current password and a new password.', code: 'MISSING_FIELDS' },
      { status: 400 }
    );
  }

  const system = await loadSystemSettings().catch(() => null);
  const strength = validatePasswordStrength(newPassword, system?.passwordMinLength ?? 8);
  if (!strength.valid) {
    return NextResponse.json(
      { error: strength.message ?? 'Choose a stronger password.', code: 'WEAK_PASSWORD' },
      { status: 400 }
    );
  }

  try {
    const user = await getUserById(session.userId);
    if (!user) {
      return NextResponse.json(
        { error: 'Your account could not be found. Please sign in again.', code: 'ACCOUNT_NOT_FOUND' },
        { status: 401 }
      );
    }

    const currentMatches = await verifyPassword(currentPassword, user.password_hash);
    if (!currentMatches) {
      return NextResponse.json(
        { error: 'Your current password is incorrect.', code: 'INVALID_CURRENT_PASSWORD' },
        { status: 400 }
      );
    }

    if (await verifyPassword(newPassword, user.password_hash)) {
      return NextResponse.json(
        { error: 'Your new password must be different from your current password.', code: 'PASSWORD_UNCHANGED' },
        { status: 400 }
      );
    }

    await updateUserPassword(session.userId, await hashPassword(newPassword));

    // Keep the current device signed in with the new password version; all
    // older sessions are rejected by the DAL.
    const updatedUser = await getUserById(session.userId);
    if (updatedUser) {
      await setSession(buildSessionPayload(updatedUser));
    }

    return NextResponse.json({ success: true });
  } catch (error) {
    console.error('[Password API] Failed to change password:', error);
    return NextResponse.json(
      { error: 'We could not change your password right now.', code: 'PASSWORD_UPDATE_FAILED' },
      { status: 500 }
    );
  }
}
