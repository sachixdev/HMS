// Service: authentication (bcrypt password check, login audit, profile).
// Bearer token issuance and revocation are handled by auth-token.service.
import bcrypt from 'bcryptjs';
import { withTransaction } from '../config/database.js';
import { env } from '../config/env.js';
import { ApiError } from '../utils/ApiError.js';
import * as userRepo from '../repositories/user.repo.js';
import * as doctorRepo from '../repositories/doctor.repo.js';
import * as departmentRepo from '../repositories/department.repo.js';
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

export async function register(input, meta = {}) {
  const roleName = String(input.role || '').trim().toUpperCase();
  const fullName = String(input.fullName || '').trim().replace(/\s+/g, ' ');
  const email = String(input.email || '').trim().toLowerCase();
  const phone = input.phone ? String(input.phone).trim() : null;
  const passwordHash = await bcrypt.hash(String(input.password), env.bcryptRounds);

  const userId = await withTransaction(async (conn) => {
    if (await userRepo.emailExists(email)) {
      throw new ApiError(409, 'DUPLICATE_RECORD', 'An account with this e-mail address already exists.');
    }
    const role = await userRepo.findRoleByName(roleName);
    if (!role) throw ApiError.badRequest('Selected role is not available.');

    let doctorPayload = null;
    if (roleName === 'DOCTOR') {
      const departmentId = Number(input.departmentId);
      const dept = await departmentRepo.findById(departmentId);
      if (!dept || !dept.is_active) {
        throw ApiError.badRequest('Selected department was not found or is inactive.');
      }
      const licenseNumber = String(input.licenseNumber || '').trim();
      if (await doctorRepo.licenseExists(licenseNumber)) {
        throw new ApiError(409, 'DUPLICATE_RECORD', 'A doctor with this license number already exists.');
      }
      doctorPayload = {
        departmentId,
        specialization: String(input.specialization || '').trim().replace(/\s+/g, ' '),
        licenseNumber,
        roomNumber: input.roomNumber ? String(input.roomNumber).trim() : null,
        isAvailable: true,
      };
    }

    const newUserId = await userRepo.create(conn, {
      roleId: role.id,
      fullName,
      email,
      passwordHash,
      phone,
    });

    if (doctorPayload) {
      await doctorRepo.create(conn, { userId: newUserId, ...doctorPayload });
    }

    await auditService.record(conn, {
      userId: newUserId,
      action: 'USER_REGISTERED',
      entityType: 'USER',
      entityId: String(newUserId),
      description: `Self-registered ${roleName} account ${email}`,
      metadata: { userId: newUserId, role: roleName },
      ipAddress: meta.ip,
    });

    return newUserId;
  });

  const user = await userRepo.findAuthUserById(userId);
  return toAuthUser(user);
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
