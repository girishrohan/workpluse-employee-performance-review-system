import { NextRequest, NextResponse } from 'next/server';
import { requireApiUser } from '@/lib/auth/api-guard';
import { isSystemAdmin, isUserRole } from '@/lib/auth/roles';
import { getDb, insertEmployee } from '@/lib/db/client';
import { createUser, getUserByEmail, getUserById, updateUser } from '@/lib/auth/user';
import { hashPassword, validatePasswordStrength } from '@/lib/auth/password';
import { recordAuditEvent } from '@/lib/audit/log';

function fail(error: string, code: string, status: number) {
  return NextResponse.json({ error, code }, { status });
}

function normalizeEmail(value: unknown): string {
  return typeof value === 'string' ? value.trim().toLowerCase() : '';
}

function cleanText(value: unknown, max = 120): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  return trimmed.slice(0, max);
}

export async function GET() {
  const auth = await requireApiUser(['super_admin', 'admin']);
  if (auth.response) return auth.response;

  try {
    const db = await getDb();
    const users = await db.all(
      `SELECT id, email, full_name, role, employee_code, is_active, manager_user_id, department, mfa_enabled,
              deactivated_at, last_login_at, created_at, updated_at
         FROM users
        ORDER BY created_at ASC`
    );
    return NextResponse.json({ users });
  } catch (error) {
    console.error('[Admin Users API] Failed to list users:', error);
    return fail('We could not load users right now.', 'USERS_LOAD_FAILED', 500);
  }
}

/** Provision a new user account (system admin only). */
export async function POST(request: NextRequest) {
  const auth = await requireApiUser(['super_admin', 'admin']);
  if (auth.response) return auth.response;
  const { session } = auth;

  let body: any;
  try {
    body = await request.json();
  } catch {
    return fail('The request was malformed.', 'INVALID_JSON', 400);
  }

  const email = normalizeEmail(body?.email);
  const fullName = cleanText(body?.fullName ?? body?.full_name, 120) ?? '';
  const password = typeof body?.password === 'string' ? body.password : '';
  const role = typeof body?.role === 'string' ? body.role.trim() : 'employee';
  const employeeCode = cleanText(body?.employeeCode ?? body?.employee_code, 32);
  const department = cleanText(body?.department, 80);
  const managerUserId = cleanText(body?.managerUserId ?? body?.manager_user_id, 80);

  if (!email || !fullName || !password) {
    return fail('Email, full name, and a temporary password are required.', 'MISSING_FIELDS', 400);
  }
  const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  if (!emailRegex.test(email)) return fail('Please enter a valid email address.', 'INVALID_EMAIL', 400);

  const passwordCheck = validatePasswordStrength(password);
  if (!passwordCheck.valid) return fail(passwordCheck.message ?? 'Choose a stronger password.', 'WEAK_PASSWORD', 400);

  if (!isUserRole(role)) {
    return fail('Choose a valid role: super_admin, admin, hr, manager, or employee.', 'INVALID_ROLE', 400);
  }

  // Only a super_admin can create another super_admin.
  if (role === 'super_admin' && session.role !== 'super_admin') {
    return fail('Only a Super Admin can create another Super Admin account.', 'SUPER_ADMIN_REQUIRED', 403);
  }

  try {
    if (await getUserByEmail(email)) {
      return fail('An account with this email already exists.', 'EMAIL_IN_USE', 409);
    }

    const db = await getDb();

    let resolvedEmployeeCode = employeeCode;
    if (employeeCode) {
      const employee = await db.get<{ employee_id: string }>('SELECT employee_id FROM employees WHERE employee_code = ?', employeeCode);
      if (!employee) {
        // Create the directory record so the login account and employee directory stay in sync.
        await insertEmployee(db, {
          employee_code: employeeCode,
          employee_name: fullName,
          department: department ?? 'General',
          job_title: role === 'manager' ? 'Manager' : role === 'hr' ? 'HR Partner' : role === 'admin' || role === 'super_admin' ? 'Administrator' : 'Team Member',
          status: 'Active',
          email,
        });
      } else {
        // Keep directory email/name/department in sync when admin provisions login.
        await db.run(
          `UPDATE employees SET email = COALESCE(?, email), employee_name = COALESCE(?, employee_name), department = COALESCE(?, department) WHERE employee_code = ?`,
          email, fullName, department, employeeCode
        );
      }
    } else {
      // No employee code supplied: create/find a directory record by email so this
      // person appears in employee lists / task assignment dropdowns.
      const existingByEmail = await db.get<{ employee_code: string }>(
        'SELECT employee_code FROM employees WHERE email IS NOT NULL AND LOWER(TRIM(email)) = LOWER(TRIM(?)) LIMIT 1',
        email
      );
      if (existingByEmail?.employee_code) {
        resolvedEmployeeCode = String(existingByEmail.employee_code);
      } else {
        const countRow = await db.get<{ c: number }>('SELECT count(*) as c FROM employees');
        const nextNum = Number(countRow?.c ?? 0) + 1;
        let generated = `EMP${String(nextNum).padStart(3, '0')}`;
        const codeExists = await db.get<{ employee_id: string }>('SELECT employee_id FROM employees WHERE employee_code = ? LIMIT 1', generated);
        if (codeExists) generated = `EMP${Date.now().toString().slice(-6)}`;
        await insertEmployee(db, {
          employee_code: generated,
          employee_name: fullName,
          department: department ?? 'General',
          job_title: role === 'manager' ? 'Manager' : role === 'hr' ? 'HR Partner' : role === 'admin' || role === 'super_admin' ? 'Administrator' : 'Team Member',
          status: 'Active',
          email,
        });
        resolvedEmployeeCode = generated;
      }
    }

    if (managerUserId) {
      const manager = await getUserById(managerUserId);
      if (!manager) return fail('The selected manager account was not found.', 'MANAGER_NOT_FOUND', 400);
    }

    const user = await createUser(email, await hashPassword(password), role as any, fullName);
    await updateUser(user.id, {
      employee_code: resolvedEmployeeCode,
      department,
      manager_user_id: managerUserId,
      is_active: 1,
      mfa_enabled: 0,
    } as any);

    const created = await getUserById(user.id);
    await recordAuditEvent({
      actor: session,
      action: 'user.created',
      targetType: 'user',
      targetId: user.id,
      summary: `Provisioned user ${email} (${role})`,
      metadata: { email, role, employeeCode, department, managerUserId },
    });

    return NextResponse.json({
      user: {
        id: created!.id,
        email: created!.email,
        full_name: created!.full_name,
        role: created!.role,
        employee_code: created!.employee_code,
        is_active: Number(created!.is_active ?? 1) === 1,
        manager_user_id: (created as any).manager_user_id ?? null,
        department: (created as any).department ?? null,
        mfa_enabled: Number((created as any).mfa_enabled ?? 0) === 1,
      },
    }, { status: 201 });
  } catch (error) {
    console.error('[Admin Users API] Failed to provision user:', error);
    return fail('We could not create that user right now.', 'USER_CREATE_FAILED', 500);
  }
}

export async function PATCH(request: NextRequest) {
  const auth = await requireApiUser(['super_admin', 'admin']);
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
  const hasManagerUserId = Object.prototype.hasOwnProperty.call(body, 'managerUserId');
  const hasDepartment = Object.prototype.hasOwnProperty.call(body, 'department');
  const hasMfaEnabled = Object.prototype.hasOwnProperty.call(body, 'mfaEnabled');
  if (!hasRole && !hasActive && !hasEmployeeCode && !hasManagerUserId && !hasDepartment && !hasMfaEnabled) {
    return fail('Provide a field to update.', 'NO_UPDATES', 400);
  }

  if (hasRole && !isUserRole(body.role)) {
    return fail('Choose a valid role: super_admin, admin, hr, manager, or employee.', 'INVALID_ROLE', 400);
  }
  if (hasActive && typeof body.isActive !== 'boolean') {
    return fail('Active status must be true or false.', 'INVALID_ACTIVE', 400);
  }
  if (hasMfaEnabled && typeof body.mfaEnabled !== 'boolean') {
    return fail('MFA flag must be true or false.', 'INVALID_MFA', 400);
  }

  // Never let the signed-in admin lock themselves out or lose system-admin access.
  if (userId === session.userId) {
    if (hasRole && !isSystemAdmin(body.role)) {
      return fail('You cannot demote your own system-admin account.', 'SELF_LOCKOUT', 400);
    }
    if (hasActive && body.isActive === false) {
      return fail('You cannot deactivate your own account.', 'SELF_LOCKOUT', 400);
    }
  }

  try {
    const target = await getUserById(userId);
    if (!target) return fail('That user could not be found.', 'USER_NOT_FOUND', 404);

    if (hasRole && body.role === 'super_admin' && session.role !== 'super_admin') {
      return fail('Only a Super Admin can grant the Super Admin role.', 'SUPER_ADMIN_REQUIRED', 403);
    }
    // Prevent non-super-admin from editing a super_admin account.
    if (target.role === 'super_admin' && session.role !== 'super_admin') {
      return fail('Only a Super Admin can modify another Super Admin account.', 'SUPER_ADMIN_REQUIRED', 403);
    }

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

    let managerUserId: string | null | undefined;
    if (hasManagerUserId) {
      const raw = typeof body.managerUserId === 'string' ? body.managerUserId.trim() : '';
      managerUserId = raw || null;
      if (managerUserId === userId) {
        return fail('A user cannot be their own manager.', 'INVALID_MANAGER', 400);
      }
      if (managerUserId) {
        const manager = await getUserById(managerUserId);
        if (!manager) return fail('The selected manager account was not found.', 'MANAGER_NOT_FOUND', 400);
      }
    }

    const department = hasDepartment ? (cleanText(body.department, 80) ?? null) : undefined;

    const patch: Record<string, unknown> = {
      ...(hasRole ? { role: body.role } : {}),
      ...(hasActive
        ? {
            is_active: body.isActive ? 1 : 0,
            deactivated_at: body.isActive ? null : new Date().toISOString(),
          }
        : {}),
      ...(employeeCode !== undefined ? { employee_code: employeeCode } : {}),
      ...(managerUserId !== undefined ? { manager_user_id: managerUserId } : {}),
      ...(department !== undefined ? { department } : {}),
      ...(hasMfaEnabled ? { mfa_enabled: body.mfaEnabled ? 1 : 0 } : {}),
    };

    await updateUser(userId, patch as any);
    const updated = await getUserById(userId);

    await recordAuditEvent({
      actor: session,
      action: hasActive && body.isActive === false ? 'user.deactivated' : hasRole ? 'user.role_changed' : 'user.updated',
      targetType: 'user',
      targetId: userId,
      summary: `Updated user ${target.email}`,
      metadata: {
        before: { role: target.role, isActive: Number(target.is_active ?? 1) === 1, employeeCode: target.employee_code },
        after: {
          role: updated?.role,
          isActive: Number(updated?.is_active ?? 1) === 1,
          employeeCode: updated?.employee_code ?? null,
          department: (updated as any)?.department ?? null,
          managerUserId: (updated as any)?.manager_user_id ?? null,
          mfaEnabled: Number((updated as any)?.mfa_enabled ?? 0) === 1,
        },
      },
    });

    return NextResponse.json({
      user: {
        id: updated!.id,
        email: updated!.email,
        full_name: updated!.full_name,
        role: updated!.role,
        employee_code: updated!.employee_code,
        is_active: Number(updated!.is_active ?? 1) === 1,
        manager_user_id: (updated as any).manager_user_id ?? null,
        department: (updated as any).department ?? null,
        mfa_enabled: Number((updated as any).mfa_enabled ?? 0) === 1,
      },
    });
  } catch (error) {
    console.error('[Admin Users API] Failed to update user:', error);
    return fail('We could not update that user right now.', 'USER_UPDATE_FAILED', 500);
  }
}
