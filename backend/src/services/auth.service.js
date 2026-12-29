// Service: authentication (bcrypt password check, login audit, profile).
// Bearer token issuance and revocation are handled by auth-token.service.
import bcrypt from 'bcryptjs';
import { withTransaction } from '../config/database.js';
import { ApiError } from '../utils/ApiError.js';
import * as userRepo from '../repositories/user.repo.js';
import * as auditService from './audit.service.js';

let dummyHash = null;
function getDummyHash() {
  // A real bcrypt hash used only to equalise timing when the e-mail is unknown.
  if (!dummyHash) dummyHash = bcrypt.hashSync('mediqueue-timing-equaliser', 10);
  return dummyHash;
}

export function toAuthUser(user) {
  return {
    id: Number(user.id),
    fullName: user.full_name,
    email: user.email,
    role: user.role,
    phone: user.phone ?? null,
    doctorId: user.doctor_id != null ? Number(user.doctor_id) : null,
    lastLoginAt: user.last_login_at ?? null,
  };
}

/** Verify credentials. Generic error for unknown e-mail, wrong password and inactive accounts. */
export async function login(email, password, meta = {}) {
  const normalizedEmail = String(email).trim().toLowerCase();
  const user = await userRepo.findAuthUserByEmail(normalizedEmail);
  const hash = user?.password_hash ?? getDummyHash();
  const passwordOk = await bcrypt.compare(String(password), hash);

  if (!user || !passwordOk || !user.is_active) {
    try {
      await auditService.log({
        userId: user?.id ?? null,
        action: 'LOGIN_FAILED',
        entityType: 'AUTH',
        entityId: user ? String(user.id) : null,
        description: 'Failed login attempt',
        metadata: { email: normalizedEmail.slice(0, 120) },
        ipAddress: meta.ip,
      });
    } catch {
      // Audit failure must not hide the authentication result.
    }
    throw new ApiError(401, 'INVALID_CREDENTIALS', 'Invalid email or password.');
  }

  await withTransaction(async (conn) => {
    await userRepo.touchLastLogin(conn, user.id);
    await auditService.record(conn, {
      userId: Number(user.id),
      action: 'LOGIN',
      entityType: 'AUTH',
      entityId: String(user.id),
      description: 'User logged in',
      ipAddress: meta.ip,
    });
  });

  return toAuthUser(user);
}

export async function logout(userId, meta = {}) {
  if (!userId) return;
  try {
    await auditService.log({
      userId,
      action: 'LOGOUT',
      entityType: 'AUTH',
      entityId: String(userId),
      description: 'User logged out',
      ipAddress: meta.ip,
    });
  } catch {
    // Logout must still clear the session if audit writing fails.
  }
}

export async function getProfile(userId) {
  const user = await userRepo.findById(userId);
  if (!user) throw ApiError.unauthorized('Your session is no longer valid.');
  return {
    id: Number(user.id),
    fullName: user.full_name,
    email: user.email,
    role: user.role,
    phone: user.phone ?? null,
    isActive: Boolean(user.is_active),
    doctorId: user.doctor_id != null ? Number(user.doctor_id) : null,
    lastLoginAt: user.last_login_at ?? null,
    createdAt: user.created_at ?? null,
  };
}
