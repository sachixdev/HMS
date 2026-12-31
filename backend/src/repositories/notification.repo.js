// Repository: in-app notifications (user-targeted or role broadcast).
import { query } from '../config/database.js';

export async function create(conn, { userId = null, roleId = null, title, message, type = 'INFO', link = null }) {
  const sql = `INSERT INTO notifications (user_id, role_id, title, message, type, link, is_read)
               VALUES (?, ?, ?, ?, ?, ?, 0)`;
  const params = [userId, roleId, title, message, type, link];
  if (conn) {
    const [result] = await conn.execute(sql, params);
    return result.insertId;
  }
  const result = await query(sql, params);
  return result.insertId;
}

export async function findById(id) {
  const rows = await query(
    `SELECT n.id, n.user_id, n.role_id, r.name AS role_name, n.title, n.message, n.type, n.link,
            n.is_read, n.read_at, n.created_at
       FROM notifications n
       LEFT JOIN roles r ON r.id = n.role_id
      WHERE n.id = ? LIMIT 1`,
    [id]
  );
  return rows[0] ?? null;
}

export async function listForUser({ userId, roleId, unreadOnly = false, page = 1, limit = 25 }) {
  const where = ['(n.user_id = ? OR n.role_id = ?)'];
  const params = [userId, roleId];
  if (unreadOnly) where.push('n.is_read = 0');
  const whereSql = `WHERE ${where.join(' AND ')}`;

  const countRows = await query(`SELECT COUNT(*) AS total FROM notifications n ${whereSql}`, params);
  const unreadRows = await query(
    'SELECT COUNT(*) AS total FROM notifications WHERE (user_id = ? OR role_id = ?) AND is_read = 0',
    [userId, roleId]
  );
  const offset = (page - 1) * limit;
  const rows = await query(
    `SELECT n.id, n.user_id, n.role_id, r.name AS role_name, n.title, n.message, n.type, n.link,
            n.is_read, n.read_at, n.created_at
       FROM notifications n
       LEFT JOIN roles r ON r.id = n.role_id
       ${whereSql}
      ORDER BY n.created_at DESC, n.id DESC
      LIMIT ${Number(limit)} OFFSET ${Number(offset)}`,
    params
  );
  return { rows, total: Number(countRows[0].total), unreadCount: Number(unreadRows[0].total) };
}

export async function listAll({ type, page = 1, limit = 25 }) {
  const where = [];
  const params = [];
  if (type) {
    where.push('n.type = ?');
    params.push(type);
  }
  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const countRows = await query(`SELECT COUNT(*) AS total FROM notifications n ${whereSql}`, params);
  const offset = (page - 1) * limit;
  const rows = await query(
    `SELECT n.id, n.user_id, u.full_name AS user_name, n.role_id, r.name AS role_name,
            n.title, n.message, n.type, n.link, n.is_read, n.read_at, n.created_at
       FROM notifications n
       LEFT JOIN users u ON u.id = n.user_id
       LEFT JOIN roles r ON r.id = n.role_id
       ${whereSql}
      ORDER BY n.created_at DESC, n.id DESC
      LIMIT ${Number(limit)} OFFSET ${Number(offset)}`,
    params
  );
  return { rows, total: Number(countRows[0].total) };
}

export async function markRead(id, userId, roleId) {
  const result = await query(
    `UPDATE notifications SET is_read = 1, read_at = NOW()
      WHERE id = ? AND (user_id = ? OR role_id = ?)`,
    [id, userId, roleId]
  );
  return result.affectedRows;
}

export async function markAllRead(userId, roleId) {
  const result = await query(
    `UPDATE notifications SET is_read = 1, read_at = NOW()
      WHERE (user_id = ? OR role_id = ?) AND is_read = 0`,
    [userId, roleId]
  );
  return result.affectedRows;
}

export async function remove(id, { userId = null, isAdmin = false } = {}) {
  const sql = isAdmin
    ? 'DELETE FROM notifications WHERE id = ?'
    : 'DELETE FROM notifications WHERE id = ? AND user_id = ?';
  const params = isAdmin ? [id] : [id, userId];
  const result = await query(sql, params);
  return result.affectedRows;
}
