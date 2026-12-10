import bcrypt from 'bcryptjs';

const SALT_ROUNDS = 12;

export async function hashPassword(password: string): Promise<string> {
  return bcrypt.hash(password, SALT_ROUNDS);
}

export async function verifyPassword(password: string, hash: string): Promise<boolean> {
  return bcrypt.compare(password, hash);
}

export function validatePasswordStrength(
  password: string,
  minLength = 8
): { valid: boolean; message?: string } {
  const effectiveMin = Number.isFinite(minLength) ? Math.max(8, Math.floor(minLength)) : 8;
  if (password.length < effectiveMin) {
    return {
      valid: false,
      message: `Password must be at least ${effectiveMin} characters long.`,
    };
  }
  return { valid: true };
}