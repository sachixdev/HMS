// Repository: staff user accounts (SQL only, parameterised).
import { query } from '../config/database.js';
import { buildUpdate, placeholders } from './helpers.js';
import { likePattern } from '../utils/pagination.js';

const AUTH_SELECT = `
  SELECT u.id, u.role_id, r.name AS role, u.full_name, u.email, u.password_hash, u.phone,
         u.is_active, u.last_login_at, u.created_at, u.updated_at,
         d.id AS doctor_id, d.department_id AS doctor_department_id
    FROM users u
    JOIN roles r ON r.id = u.role_id
    LEFT JOIN doctors d ON d.user_id = u.id`;

const UPDATE_COLUMNS = {
  roleId: 'role_id',
  fullName: 'full_name',
  phone: 'phone',
  isActive: 'is_active',
  passwordHash: 'password_hash',
};

export async function findAuthUserById(id) {
  const rows = await query(`${AUTH_SELECT} WHERE u.id = ? LIMIT 1`, [id]);
  return rows[0] ?? null;
}

export async function findAuthUserByEmail(email) {
  const rows = await query(`${AUTH_SELECT} WHERE u.email = ? LIMIT 1`, [email]);
  return rows[0] ?? null;
}

export async function emailExists(email, excludeId = 0) {
  const rows = await query('SELECT id FROM users WHERE email = ? AND id <> ? LIMIT 1', [email, excludeId]);
  return rows.length > 0;
}

export async function findRoleByName(name) {
  const rows = await query('SELECT id, name FROM roles WHERE name = ? LIMIT 1', [name]);
  return rows[0] ?? null;
}

export async function touchLastLogin(conn, id) {
  await conn.execute('UPDATE users SET last_login_at = NOW() WHERE id = ?', [id]);
}

export async function create(conn, { roleId, fullName, email, passwordHash, phone = null }) {
  const [result] = await conn.execute(
    `INSERT INTO users (role_id, full_name, email, password_hash, phone, is_active)
     VALUES (?, ?, ?, ?, ?, 1)`,
    [roleId, fullName, email, passwordHash, phone]
  );
  return result.insertId;
}

export async function update(conn, id, fields) {
  const built = buildUpdate(fields, UPDATE_COLUMNS);
  if (!built) return 0;
  const [result] = await conn.execute(`UPDATE users SET ${built.clause} WHERE id = ?`, [...built.params, id]);
  return result.affectedRows;
}

export async function lockById(conn, id) {
  const [rows] = await conn.execute(
    `SELECT u.id, u.role_id, r.name AS role, u.full_name, u.email, u.phone, u.is_active
       FROM users u JOIN roles r ON r.id = u.role_id WHERE u.id = ? FOR UPDATE`,
    [id]
  );
  return rows[0] ?? null;
}

export async function countActiveAdmins(conn, excludeId = 0) {
  const [rows] = await conn.execute(
    `SELECT COUNT(*) AS total FROM users u JOIN roles r ON r.id = u.role_id
      WHERE r.name = 'ADMIN' AND u.is_active = 1 AND u.id <> ?`,
    [excludeId]
  );
  return Number(rows[0].total);
}

/** Paginated staff list. Never selects password_hash. */
export async function list({ role, search, isActive, page, limit }) {
  const where = [];
  const params = [];
  if (role) {
    where.push('r.name = ?');
    params.push(role);
  }
  if (isActive !== undefined) {
    where.push('u.is_active = ?');
    params.push(isActive ? 1 : 0);
  }
  if (search) {
    where.push('(u.full_name LIKE ? OR u.email LIKE ?)');
    const pattern = likePattern(search);
    params.push(pattern, pattern);
  }
  const whereSql = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
  const countRows = await query(
    `SELECT COUNT(*) AS total FROM users u JOIN roles r ON r.id = u.role_id ${whereSql}`,
    params
  );
  const offset = (page - 1) * limit;
  const rows = await query(
    `SELECT u.id, u.full_name, u.email, u.phone, u.is_active, u.last_login_at, u.created_at, r.name AS role,
            d.id AS doctor_id
       FROM users u
       JOIN roles r ON r.id = u.role_id
       LEFT JOIN doctors d ON d.user_id = u.id
       ${whereSql}
      ORDER BY u.id ASC
      LIMIT ${Number(limit)} OFFSET ${Number(offset)}`,
    params
  );
  return { rows, total: Number(countRows[0].total) };
}

export async function findById(id) {
  const rows = await query(
    `SELECT u.id, u.role_id, r.name AS role, u.full_name, u.email, u.phone, u.is_active,
            u.last_login_at, u.created_at, d.id AS doctor_id
       FROM users u
       JOIN roles r ON r.id = u.role_id
       LEFT JOIN doctors d ON d.user_id = u.id
      WHERE u.id = ? LIMIT 1`,
    [id]
  );
  return rows[0] ?? null;
}

export { placeholders };
