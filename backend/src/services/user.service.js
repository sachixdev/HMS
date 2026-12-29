// Service: staff account administration (ADMIN only).
// Doctor accounts are created through the doctors module (user + doctor profile
// in one transaction); this module manages ADMIN, RECEPTIONIST and NURSE accounts.
import bcrypt from 'bcryptjs';
import { withTransaction } from '../config/database.js';
import { env } from '../config/env.js';
import { ApiError } from '../utils/ApiError.js';
import { getPagination } from '../utils/pagination.js';
import { paginationMeta } from '../utils/response.js';
import { mapUser } from '../utils/mappers.js';
import * as userRepo from '../repositories/user.repo.js';
import * as doctorRepo from '../repositories/doctor.repo.js';
import * as authTokenRepo from '../repositories/auth-token.repo.js';
import * as auditService from './audit.service.js';

const MANAGEABLE_ROLES = ['ADMIN', 'RECEPTIONIST', 'NURSE'];

export async function listUsers(query) {
  const { page, limit } = getPagination(query);
  let isActive;
  if (query.isActive === 'true' || query.isActive === '1') isActive = true;
  else if (query.isActive === 'false' || query.isActive === '0') isActive = false;
  const { rows, total } = await userRepo.list({
    role: query.role || undefined,
    search: query.search?.trim() || undefined,
    isActive,
    page,
    limit,
  });
  return { items: rows.map(mapUser), meta: paginationMeta({ page, limit, total }) };
}

export async function getUser(id) {
  const row = await userRepo.findById(id);
  if (!row) throw new ApiError(404, 'NOT_FOUND', 'User was not found.');
  return mapUser(row);
}

export async function createUser(input, actor, meta = {}) {
  const roleName = input.role;
  if (!MANAGEABLE_ROLES.includes(roleName)) {
    throw ApiError.badRequest('role must be one of ADMIN, RECEPTIONIST or NURSE. Doctor accounts are created through POST /api/doctors.');
  }
  const email = input.email.trim().toLowerCase();
  const fullName = input.fullName.trim().replace(/\s+/g, ' ');
  const passwordHash = await bcrypt.hash(input.password, env.bcryptRounds);

  const id = await withTransaction(async (conn) => {
    if (await userRepo.emailExists(email)) throw new ApiError(409, 'DUPLICATE_RECORD', 'A user with this e-mail already exists.');
    const role = await userRepo.findRoleByName(roleName);
    if (!role) throw new Error(`Role ${roleName} is missing from the roles table.`);
    const newId = await userRepo.create(conn, {
      roleId: role.id,
      fullName,
      email,
      passwordHash,
      phone: input.phone ? input.phone.trim() : null,
    });
    await auditService.record(conn, {
      userId: actor.id,
      action: 'USER_CREATED',
      entityType: 'USER',
      entityId: String(newId),
      description: `Created ${roleName} account ${email}`,
      metadata: { userId: newId, role: roleName },
      ipAddress: meta.ip,
    });
    return newId;
  });
  return getUser(id);
}

export async function updateUser(id, input, actor, meta = {}) {
  await withTransaction(async (conn) => {
    const current = await userRepo.lockById(conn, id);
    if (!current) throw new ApiError(404, 'NOT_FOUND', 'User was not found.');
    const fields = {};

    if (input.fullName !== undefined) fields.fullName = input.fullName.trim().replace(/\s+/g, ' ');
    if (input.phone !== undefined) fields.phone = input.phone ? input.phone.trim() : null;

    if (input.isActive !== undefined) {
      const nextActive = input.isActive ? 1 : 0;
      if (nextActive !== Number(current.is_active)) {
        if (id === actor.id && nextActive === 0) throw new ApiError(409, 'CONFLICT', 'You cannot deactivate your own account.');
        if (current.role === 'ADMIN' && nextActive === 0) {
          const others = await userRepo.countActiveAdmins(conn, id);
          if (others === 0) throw new ApiError(409, 'CONFLICT', 'At least one active administrator is required.');
        }
        fields.isActive = nextActive;
      }
    }

    if (input.role !== undefined && input.role !== current.role) {
      if (!MANAGEABLE_ROLES.includes(input.role)) {
        throw ApiError.badRequest('role must be one of ADMIN, RECEPTIONIST or NURSE.');
      }
      if (id === actor.id) throw new ApiError(409, 'CONFLICT', 'You cannot change your own role.');
      if (current.role === 'DOCTOR') throw new ApiError(409, 'CONFLICT', 'Doctor accounts are managed through the doctors module.');
      let doctorProfile = null;
      try {
        doctorProfile = await doctorRepo.findByUserId(id);
      } catch {
        doctorProfile = null;
      }
      if (doctorProfile) throw new ApiError(409, 'CONFLICT', 'This account has a doctor profile and its role cannot be changed here.');
      if (current.role === 'ADMIN' && input.role !== 'ADMIN') {
        const others = await userRepo.countActiveAdmins(conn, id);
        if (others === 0) throw new ApiError(409, 'CONFLICT', 'At least one active administrator is required.');
      }
      const role = await userRepo.findRoleByName(input.role);
      if (!role) throw new Error(`Role ${input.role} is missing from the roles table.`);
      fields.roleId = role.id;
    }

    if (Object.keys(fields).length === 0) throw ApiError.badRequest('No updatable fields were supplied.');
    await userRepo.update(conn, id, fields);
    if (fields.isActive === 0) {
      await authTokenRepo.revokeAllForUser(conn, id);
    }
    await auditService.record(conn, {
      userId: actor.id,
      action: 'USER_UPDATED',
      entityType: 'USER',
      entityId: String(id),
      description: `Updated staff account ${id}`,
      metadata: { userId: id, fields: Object.keys(fields), role: input.role, isActive: fields.isActive },
      ipAddress: meta.ip,
    });
  });
  return getUser(id);
}

export async function resetPassword(id, input, actor, meta = {}) {
  const passwordHash = await bcrypt.hash(input.password, env.bcryptRounds);
  await withTransaction(async (conn) => {
    const current = await userRepo.lockById(conn, id);
    if (!current) throw new ApiError(404, 'NOT_FOUND', 'User was not found.');
    await userRepo.update(conn, id, { passwordHash });
    await authTokenRepo.revokeAllForUser(conn, id);
    await auditService.record(conn, {
      userId: actor.id,
      action: 'USER_PASSWORD_RESET',
      entityType: 'USER',
      entityId: String(id),
      description: `Reset password for staff account ${id}`,
      metadata: { userId: id },
      ipAddress: meta.ip,
    });
  });
  return { id: Number(id), passwordReset: true };
}
