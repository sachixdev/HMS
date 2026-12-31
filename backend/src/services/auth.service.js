// Service: authentication (ADMIN & PATIENT only), bcrypt password check,
// public PATIENT registration (linked user + patient profile in one transaction),
// profile update, password change, and notification preferences.
import bcrypt from 'bcryptjs';
import { withTransaction } from '../config/database.js';
import { env } from '../config/env.js';
import { ApiError } from '../utils/ApiError.js';
import * as userRepo from '../repositories/user.repo.js';
import * as patientRepo from '../repositories/patient.repo.js';
import * as sequenceRepo from '../repositories/sequence.repo.js';
import * as sessionRepo from '../repositories/session.repo.js';
import * as notificationRepo from '../repositories/notification.repo.js';
import * as auditService from './audit.service.js';

let dummyHash = null;
function getDummyHash() {
  if (!dummyHash) dummyHash = bcrypt.hashSync('mediqueue-timing-equaliser', 10);
  return dummyHash;
}

export function toAuthUser(user) {
  let prefs = user.notification_prefs;
  if (typeof prefs === 'string') {
    try {
      prefs = JSON.parse(prefs);
    } catch {
      prefs = null;
    }
  }
  return {
    id: Number(user.id),
    fullName: user.full_name,
    email: user.email,
    role: user.role,
    phone: user.phone ?? null,
    patientId: user.patient_id != null ? Number(user.patient_id) : null,
    patientCode: user.patient_code ?? null,
    lastLoginAt: user.last_login_at ?? null,
    notificationPrefs: prefs ?? {
      appointmentUpdates: true,
      tokenAlerts: true,
      announcements: true,
    },
  };
}

export async function login(email, password, meta = {}) {
  const normalizedEmail = String(email).trim().toLowerCase();
  const user = await userRepo.findAuthUserByEmail(normalizedEmail);
  const hash = user?.password_hash ?? getDummyHash();
  const passwordOk = await bcrypt.compare(String(password), hash);

  if (!user || !passwordOk || !user.is_active || !['ADMIN', 'PATIENT'].includes(user.role)) {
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
      /* ignore audit error */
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
      description: `${user.role} user logged in`,
      ipAddress: meta.ip,
    });
  });

  return toAuthUser(user);
}

/** Public registration creates PATIENT accounts exclusively with a linked patient profile. */
export async function registerPatient(input, meta = {}) {
  const fullName = String(input.fullName || '').trim().replace(/\s+/g, ' ');
  const email = String(input.email || '').trim().toLowerCase();
  const phone = String(input.phone || '').trim();
  const passwordHash = await bcrypt.hash(String(input.password), env.bcryptRounds);

  const userId = await withTransaction(async (conn) => {
    if (await userRepo.emailExists(email)) {
      throw new ApiError(409, 'DUPLICATE_RECORD', 'An account with this e-mail address already exists.');
    }
    const role = await userRepo.findRoleByName('PATIENT');
    if (!role) throw new Error('PATIENT role is missing from the roles table.');

    // Check patient duplicates before creating the user account.
    const dup = await patientRepo.findDuplicate(conn, {
      phone,
      email,
      fullName,
      dateOfBirth: input.dateOfBirth,
    });
    if (dup) {
      throw new ApiError(
        409,
        'DUPLICATE_RECORD',
        'A patient record with this phone number, e-mail, or name and date of birth already exists. Please contact the hospital administrator.'
      );
    }

    const newUserId = await userRepo.create(conn, {
      roleId: role.id,
      fullName,
      email,
      passwordHash,
      phone,
    });
    const seq = await sequenceRepo.nextPatientCode(conn);
    const patientCode = `PT-${String(seq).padStart(6, '0')}`;
    const patientId = await patientRepo.create(conn, {
      userId: newUserId,
      patientCode,
      fullName,
      dateOfBirth: input.dateOfBirth,
      gender: input.gender,
      phone,
      email,
      address: input.address ? String(input.address).trim() : null,
      bloodGroup: input.bloodGroup || 'UNKNOWN',
      emergencyContactName: input.emergencyContactName ? String(input.emergencyContactName).trim() : null,
      emergencyContactPhone: input.emergencyContactPhone ? String(input.emergencyContactPhone).trim() : null,
      createdBy: newUserId,
    });

    await notificationRepo.create(conn, {
      userId: newUserId,
      title: 'Welcome to MediQueue',
      message: `Your patient account (${patientCode}) is ready. Book appointments and track your live priority queue from your dashboard.`,
      type: 'SUCCESS',
      link: '/patient/dashboard.html',
    });

    await auditService.record(conn, {
      userId: newUserId,
      action: 'PATIENT_SELF_REGISTERED',
      entityType: 'PATIENT',
      entityId: patientCode,
      description: `Self-registered patient account ${patientCode}`,
      metadata: { userId: newUserId, patientId, role: 'PATIENT' },
      ipAddress: meta.ip,
    });

    return newUserId;
  });

  const user = await userRepo.findAuthUserById(userId);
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
    /* logout proceeds even if audit fails */
  }
}

export async function getProfile(userId) {
  const user = await userRepo.findById(userId);
  if (!user) throw ApiError.unauthorized('Your session is no longer valid.');
  return {
    ...toAuthUser(user),
    isActive: Boolean(user.is_active),
    createdAt: user.created_at ?? null,
  };
}

export async function updateOwnProfile(userId, input, meta = {}) {
  const fields = {};
  if (input.fullName !== undefined) fields.fullName = input.fullName.trim().replace(/\s+/g, ' ');
  if (input.phone !== undefined) fields.phone = input.phone ? input.phone.trim() : null;
  if (Object.keys(fields).length === 0) throw ApiError.badRequest('No updatable fields were supplied.');

  await withTransaction(async (conn) => {
    const user = await userRepo.lockById(conn, userId);
    if (!user) throw ApiError.unauthorized('Your session is no longer valid.');
    await userRepo.update(conn, userId, fields);
    if (user.role === 'PATIENT') {
      const patient = await patientRepo.findByUserId(userId);
      if (patient) {
        const pFields = {};
        if (fields.fullName !== undefined) pFields.fullName = fields.fullName;
        if (fields.phone !== undefined && fields.phone) pFields.phone = fields.phone;
        if (Object.keys(pFields).length > 0) await patientRepo.update(conn, patient.id, pFields);
      }
    }
    await auditService.record(conn, {
      userId,
      action: 'PROFILE_UPDATED',
      entityType: 'USER',
      entityId: String(userId),
      description: 'Updated own profile',
      metadata: { fields: Object.keys(fields) },
      ipAddress: meta.ip,
    });
  });

  return getProfile(userId);
}

export async function changePassword(userId, currentPassword, newPassword, meta = {}) {
  await withTransaction(async (conn) => {
    const user = await userRepo.lockById(conn, userId);
    if (!user) throw ApiError.unauthorized('Your session is no longer valid.');
    const ok = await bcrypt.compare(String(currentPassword), user.password_hash);
    if (!ok) throw new ApiError(400, 'INVALID_PASSWORD', 'Current password is incorrect.');
    const same = await bcrypt.compare(String(newPassword), user.password_hash);
    if (same) throw ApiError.badRequest('New password must be different from your current password.');
    const passwordHash = await bcrypt.hash(String(newPassword), env.bcryptRounds);
    await userRepo.update(conn, userId, { passwordHash });
    await sessionRepo.destroyAllForUser(conn, userId);
    await auditService.record(conn, {
      userId,
      action: 'PASSWORD_CHANGED',
      entityType: 'USER',
      entityId: String(userId),
      description: 'Changed account password',
      ipAddress: meta.ip,
    });
  });
  return { changed: true };
}

export async function updateNotificationPrefs(userId, input) {
  const prefs = {
    appointmentUpdates: input.appointmentUpdates !== false,
    tokenAlerts: input.tokenAlerts !== false,
    announcements: input.announcements !== false,
  };
  await userRepo.update(null, userId, { notificationPrefs: prefs });
  return { notificationPrefs: prefs };
}
