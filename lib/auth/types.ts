export type UserRole = 'super_admin' | 'admin' | 'hr' | 'manager' | 'employee';

export interface User {
  id: string;
  email: string;
  password_hash: string;
  role: UserRole;
  full_name: string;
  employee_code: string | null;
  is_active?: number;
  /** Version marker used to invalidate sessions when the password changes. */
  password_changed_at: string | null;
  manager_user_id?: string | null;
  department?: string | null;
  mfa_enabled?: number;
  deactivated_at?: string | null;
  last_login_at?: string | null;
  created_at: string;
  updated_at: string;
}

export interface SessionPayload {
  userId: string;
  email: string;
  role: UserRole;
  fullName: string;
  employeeCode: string | null;
  /** Mirrors users.password_changed_at; old versions are rejected by the DAL. */
  passwordVersion?: string | null;
  iat: number;
  exp: number;
}

export interface AuthResult {
  success: boolean;
  user?: {
    id: string;
    email: string;
    role: UserRole;
    full_name: string;
    employee_code: string | null;
  };
  error?: string;
}

export interface RegisterInput {
  email: string;
  password: string;
  name: string;
}

export interface LoginInput {
  email: string;
  password: string;
}