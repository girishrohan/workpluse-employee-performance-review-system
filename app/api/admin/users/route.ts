import { NextRequest, NextResponse } from 'next/server';
import { requireApiUser } from '@/lib/auth/api-guard';
import { isUserRole } from '@/lib/auth/roles';
import { getDb } from '@/lib/db/client';
import { getUserById, updateUser } from '@/lib/auth/user';

function fail(error: string, code: string, status: number) {
  return NextResponse.json({ error, code }, { status });
}

export async function GET() {
  const auth = await requireApiUser(['admin']);
  if (auth.response) return auth.response;

  try {
    const db = await getDb();
    const users = await db.all(
      `SELECT id, email, full_name, role, employee_code, is_active, created_at, updated_at
       FROM users
       ORDER BY created_at ASC`
    );
    return NextResponse.json({ users });
  } catch (error) {
    console.error('[Admin Users API] Failed to list users:', error);
    return fail('We could not load users right now.', 'USERS_LOAD_FAILED', 500);
  }
}

export async function PATCH(request: NextRequest) {
  const auth = await requireApiUser(['admin']);
  if (auth.response) return auth.response;
  const { session } = auth;

  let body: any;
  try {
    body = await request.json();
  } catch {
    return fail('The request was malformed.', 'INVALID_JSON', 400);
  }

  const userId = typeof body?.userId === 'string' ? body.userId.trim() : '';
  if (!userId) return fail('A user ID is required.', 'MISSING_USER_ID', 400);

  const hasRole = Object.prototype.hasOwnProperty.call(body, 'role');
  const hasActive = Object.prototype.hasOwnProperty.call(body, 'isActive');
  const hasEmployeeCode = Object.prototype.hasOwnProperty.call(body, 'employeeCode');
  if (!hasRole && !hasActive && !hasEmployeeCode) {
    return fail('Provide a role, active status, or employee code to update.', 'NO_UPDATES', 400);
  }

  if (hasRole && !isUserRole(body.role)) {
    return fail('Choose a valid role: admin, hr, or employee.', 'INVALID_ROLE', 400);
  }
  if (hasActive && typeof body.isActive !== 'boolean') {
    return fail('Active status must be true or false.', 'INVALID_ACTIVE', 400);
  }

  // Never let the signed-in admin lock themselves out or lose admin access.
  if (userId === session.userId) {
    if ((hasRole && body.role !== 'admin') || (hasActive && body.isActive === false)) {
      return fail('You cannot demote or deactivate your own account.', 'SELF_LOCKOUT', 400);
    }
  }

  try {
    const target = await getUserById(userId);
    if (!target) return fail('That user could not be found.', 'USER_NOT_FOUND', 404);

    let employeeCode: string | null | undefined;
    if (hasEmployeeCode) {
      const raw = typeof body.employeeCode === 'string' ? body.employeeCode.trim() : '';
      employeeCode = raw || null;
      if (employeeCode) {
        const db = await getDb();
        const employee = await db.get(
          'SELECT employee_id FROM employees WHERE employee_code = ?',
          employeeCode
        );
        if (!employee) {
          return fail('No employee record uses that employee code.', 'EMPLOYEE_CODE_NOT_FOUND', 400);
        }
      }
    }

    await updateUser(userId, {
      ...(hasRole ? { role: body.role } : {}),
      ...(hasActive ? { is_active: body.isActive ? 1 : 0 } : {}),
      ...(employeeCode !== undefined ? { employee_code: employeeCode } : {}),
    });

    const updated = await getUserById(userId);
    return NextResponse.json({
      user: {
        id: updated!.id,
        email: updated!.email,
        full_name: updated!.full_name,
        role: updated!.role,
        employee_code: updated!.employee_code,
        is_active: Number(updated!.is_active ?? 1) === 1,
      },
    });
  } catch (error) {
    console.error('[Admin Users API] Failed to update user:', error);
    return fail('We could not update that user right now.', 'USER_UPDATE_FAILED', 500);
  }
}
