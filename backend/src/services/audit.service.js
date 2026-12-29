// Service: audit trail. Business services call record(conn, ...) inside their
// transaction so the audit row commits or rolls back together with the change.
import * as auditRepo from '../repositories/audit.repo.js';
import { mapUser } from '../utils/mappers.js';
import { getPagination } from '../utils/pagination.js';
import { paginationMeta } from '../utils/response.js';

function parseMetadata(value) {
  if (value === null || value === undefined) return null;
  if (typeof value === 'object') return value;
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
}

/** Write an audit row inside an existing transaction connection. */
export function record(conn, entry) {
  return auditRepo.record(conn, entry);
}

/** Write an audit row on the pool (login/logout/report exports). */
export function log(entry) {
  return auditRepo.record(null, entry);
}

export async function listAuditLogs(query) {
  const { page, limit } = getPagination(query);
  const { rows, total } = await auditRepo.list({
    action: query.action,
    entityType: query.entityType,
    userId: query.userId ? Number(query.userId) : undefined,
    dateFrom: query.dateFrom,
    dateTo: query.dateTo,
    page,
    limit,
  });
  return {
    items: rows.map((r) => ({
      id: Number(r.id),
      userId: r.user_id != null ? Number(r.user_id) : null,
      userName: r.user_name ?? null,
      action: r.action,
      entityType: r.entity_type,
      entityId: r.entity_id ?? null,
      description: r.description ?? null,
      metadata: parseMetadata(r.metadata),
      ipAddress: r.ip_address ?? null,
      createdAt: r.created_at,
    })),
    meta: paginationMeta({ page, limit, total }),
  };
}

export { mapUser };
