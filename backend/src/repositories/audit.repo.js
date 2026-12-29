// Repository: audit log (append-only security and activity trail).
// Sensitive values (passwords, session tokens, clinical text) must never be put
// into the description or metadata by callers.
import { query } from '../config/database.js';

/**
 * Insert one audit row. Pass a transaction connection to make the audit entry
 * atomic with the business change; pass null to write it on the pool.
 */
export async function record(conn, entry) {
  const sql = `INSERT INTO audit_logs (user_id, action, entity_type, entity_id, description, metadata, ip_address)
               VALUES (?, ?, ?, ?, ?, ?, ?)`;
  const params = [
    entry.userId ?? null,
    entry.action,
    entry.entityType,
    entry.entityId != null ? String(entry.entityId).slice(0, 64) : null,
    entry.description != null ? String(entry.description).slice(0, 255) : null,
    entry.metadata != null ? JSON.stringify(entry.metadata) : null,
    entry.ipAddress ? String(entry.ipAddress).slice(0, 45) : null,
  ];
  if (conn) {
    const [result] = await conn.execute(sql, params);
    return result.insertId;
  }
  const result = await query(sql, params);
  return result.insertId;
}

export async function list({ action, entityType, userId, dateFrom, dateTo, page, limit }) {
  const where = [];
  const params = [];
  if (action) {
    where.push('a.action = ?');
    params.push(action);
  }
  if (entityType) {
    where.push('a.entity_type = ?');
    params.push(entityType);
  }
  if (userId) {
    where.push('a.user_id = ?');
    params.push(userId);
  }
  if (dateFrom) {
    where.push('a.created_at >= ?');
    params.push(`${dateFrom} 00:00:00`);
  }
  if (dateTo) {
    where.push('a.created_at < DATE_ADD(?, INTERVAL 1 DAY)');
    params.push(dateTo);
  }
  const whereSql = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
  const countRows = await query(`SELECT COUNT(*) AS total FROM audit_logs a ${whereSql}`, params);
  const offset = (page - 1) * limit;
  const rows = await query(
    `SELECT a.id, a.user_id, u.full_name AS user_name, a.action, a.entity_type, a.entity_id,
            a.description, a.metadata, a.ip_address, a.created_at
       FROM audit_logs a
       LEFT JOIN users u ON u.id = a.user_id
       ${whereSql}
      ORDER BY a.created_at DESC, a.id DESC
      LIMIT ${Number(limit)} OFFSET ${Number(offset)}`,
    params
  );
  return { rows, total: Number(countRows[0].total) };
}
