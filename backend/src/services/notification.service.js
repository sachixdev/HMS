// Service: in-app notifications (personal inbox & ADMIN broadcasts).
import { ApiError } from '../utils/ApiError.js';
import { getPagination } from '../utils/pagination.js';
import { paginationMeta } from '../utils/response.js';
import * as notificationRepo from '../repositories/notification.repo.js';
import * as userRepo from '../repositories/user.repo.js';
import * as realtime from './realtime.service.js';

function mapNotification(r) {
  return {
    id: Number(r.id),
    userId: r.user_id != null ? Number(r.user_id) : null,
    userName: r.user_name ?? null,
    roleId: r.role_id != null ? Number(r.role_id) : null,
    roleName: r.role_name ?? null,
    title: r.title,
    message: r.message,
    type: r.type,
    link: r.link ?? null,
    isRead: Boolean(r.is_read),
    readAt: r.read_at ?? null,
    createdAt: r.created_at,
  };
}

export async function listMine(user, query = {}) {
  const { page, limit } = getPagination(query);
  const unreadOnly = query.unread === '1' || query.unread === 'true';
  const { rows, total, unreadCount } = await notificationRepo.listForUser({
    userId: user.id,
    roleId: user.roleId,
    unreadOnly,
    page,
    limit,
  });
  return {
    items: rows.map(mapNotification),
    meta: { ...paginationMeta({ page, limit, total }), unreadCount },
  };
}

export async function listAll(query = {}) {
  const { page, limit } = getPagination(query);
  const { rows, total } = await notificationRepo.listAll({
    type: query.type || undefined,
    page,
    limit,
  });
  return { items: rows.map(mapNotification), meta: paginationMeta({ page, limit, total }) };
}

export async function broadcast(input, actor) {
  let userId = null;
  let roleId = null;
  let roleName = null;

  if (input.targetUserId) {
    const target = await userRepo.findById(Number(input.targetUserId));
    if (!target) throw new ApiError(404, 'NOT_FOUND', 'Target user was not found.');
    userId = Number(target.id);
  } else if (input.targetRole) {
    if (!['ADMIN', 'PATIENT'].includes(input.targetRole)) {
      throw ApiError.badRequest('targetRole must be ADMIN or PATIENT.');
    }
    const role = await userRepo.findRoleByName(input.targetRole);
    if (!role) throw new Error(`Role ${input.targetRole} not found.`);
    roleId = Number(role.id);
    roleName = role.name;
  } else {
    const role = await userRepo.findRoleByName('PATIENT');
    if (!role) throw new Error('PATIENT role not found.');
    roleId = Number(role.id);
    roleName = 'PATIENT';
  }

  const id = await notificationRepo.create(null, {
    userId,
    roleId,
    title: input.title.trim(),
    message: input.message.trim(),
    type: input.type || 'INFO',
    link: input.link ? input.link.trim() : null,
  });
  const created = mapNotification(await notificationRepo.findById(id));
  realtime.publishNotification({ userId, role: roleName, notification: created });
  return created;
}

export async function markRead(id, user) {
  const affected = await notificationRepo.markRead(id, user.id, user.roleId);
  if (!affected) throw new ApiError(404, 'NOT_FOUND', 'Notification was not found.');
  return { id: Number(id), isRead: true };
}

export async function markAllRead(user) {
  const count = await notificationRepo.markAllRead(user.id, user.roleId);
  return { updated: count };
}

export async function deleteNotification(id, user) {
  const affected = await notificationRepo.remove(id, { userId: user.id, isAdmin: user.role === 'ADMIN' });
  if (!affected) throw new ApiError(404, 'NOT_FOUND', 'Notification was not found.');
  return { deleted: true };
}
