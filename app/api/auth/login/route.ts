import { NextRequest, NextResponse } from 'next/server';
import bcrypt from 'bcrypt';
import { getUserByEmail, seedDefaultAdmin } from '@/lib/auth/user';
import { createToken } from '@/lib/auth/jwt';
import { setSession } from '@/lib/auth/session';
import type { SessionPayload } from '@/lib/auth/types';

export async function POST(request: NextRequest) {
  try {
    // 1. Automatic Database Auto-Migration & Admin Seeding Check
    try {
      await seedDefaultAdmin();
    } catch (seedError) {
      console.error('[Auth API] Database connection or auto-seeding error during login:', seedError);
      return NextResponse.json(
        { error: 'Database service is currently unavailable. Please try again.' },
        { status: 500 }
      );
    }

    // 2. Parse and validate request body
    let body: any;
    try {
      body = await request.json();
    } catch (parseError) {
      console.error('[Auth API] Failed to parse JSON request body:', parseError);
      return NextResponse.json(
        { error: 'Invalid JSON request format.' },
        { status: 400 }
      );
    }

    const { email, password } = body ?? {};

    if (!email || typeof email !== 'string' || !password || typeof password !== 'string') {
      console.error('[Auth API] Validation failed: missing email or password');
      return NextResponse.json(
        { error: 'Email and password are required' },
        { status: 400 }
      );
    }

    const normalizedEmail = email.trim().toLowerCase();

    // 3. Retrieve user from SQLite database
    let user;
    try {
      user = await getUserByEmail(normalizedEmail);
    } catch (dbError) {
      console.error(`[Auth API] Database query error fetching user (${normalizedEmail}):`, dbError);
      return NextResponse.json(
        { error: 'Database error occurred while fetching user.' },
        { status: 500 }
      );
    }

    if (!user) {
      console.error(`[Auth API] Login failed: User not found for email: ${normalizedEmail}`);
      return NextResponse.json(
        { error: 'Invalid email or password' },
        { status: 401 }
      );
    }

    // 4. Safely verify submitted password against seeded password_hash using bcrypt.compare
    let isPasswordValid = false;
    try {
      if (!user.password_hash) {
        throw new Error('User record missing password_hash');
      }
      isPasswordValid = await bcrypt.compare(password, user.password_hash);
    } catch (bcryptError) {
      console.error(`[Auth API] Bcrypt comparison error for user (${normalizedEmail}):`, bcryptError);
      return NextResponse.json(
        { error: 'Authentication service error during password verification.' },
        { status: 500 }
      );
    }

    if (!isPasswordValid) {
      console.error(`[Auth API] Login failed: Password mismatch for user: ${normalizedEmail}`);
      return NextResponse.json(
        { error: 'Invalid email or password' },
        { status: 401 }
      );
    }

    // 5. Construct session payload
    const nowInSeconds = Math.floor(Date.now() / 1000);
    const sessionPayload: SessionPayload = {
      userId: String(user.id),
      email: user.email,
      role: user.role,
      fullName: user.full_name,
      employeeCode: user.employee_code ?? null,
      iat: nowInSeconds,
      exp: nowInSeconds + 24 * 60 * 60, // 24 hours
    };

    // 6. Sign JWT token
    const secret = process.env.AUTH_SECRET || 'workpulse-super-secret-jwt-key-minimum-32-chars!';
    let token: string;
    try {
      token = await createToken(sessionPayload, secret);
    } catch (jwtError) {
      console.error('[Auth API] JWT signing error during login:', jwtError);
      return NextResponse.json(
        { error: 'Failed to generate session token.' },
        { status: 500 }
      );
    }

    // Persist session in cookie store helper
    try {
      await setSession(sessionPayload);
    } catch (sessionError) {
      console.warn('[Auth API] setSession warning (non-fatal):', sessionError);
    }

    // 7. Prepare response with signed session cookie and redirectUrl
    const response = NextResponse.json({
      success: true,
      redirectUrl: '/dashboard',
    });

    response.cookies.set('workpulse_session', token, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax',
      path: '/',
      maxAge: 60 * 60 * 24, // 24 hours
    });

    console.log(`[Auth API] Successfully authenticated: ${normalizedEmail} (Role: ${user.role})`);
    return response;
  } catch (unhandledError) {
    console.error('[Auth API] Unexpected unhandled error in login route:', unhandledError);
    return NextResponse.json(
      { error: 'An unexpected error occurred during login' },
      { status: 500 }
    );
  }
}
