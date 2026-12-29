// Repository: departments (SQL only, parameterised).
import { query } from '../config/database.js';
import { buildUpdate } from './helpers.js';

const UPDATE_COLUMNS = {
  name: 'name',
  description: 'description',
  location: 'location',
  isActive: 'is_active',
};

export async function list({ includeInactive = false } = {}) {
  const where = includeInactive ? '' : 'WHERE is_active = 1';
  return query(
    `SELECT id, code, name, description, location, is_active, created_at, updated_at
       FROM departments ${where} ORDER BY name ASC`
  );
}

/** Departments with live counts for staff views. */
export async function listWithCounts({ includeInactive = true } = {}) {
  const where = includeInactive ? '' : 'WHERE d.is_active = 1';
  const rows = await query(
    `SELECT d.id, d.code, d.name, d.description, d.location, d.is_active, d.created_at, d.updated_at,
            (SELECT COUNT(*) FROM queue_entries q WHERE q.department_id = d.id AND q.status = 'WAITING') AS waiting_count,
            (SELECT COUNT(*) FROM queue_entries q WHERE q.department_id = d.id AND q.status = 'CALLED') AS called_count,
            (SELECT COUNT(*) FROM queue_entries q WHERE q.department_id = d.id AND q.status = 'IN_CONSULTATION') AS in_consultation_count,
            (SELECT COUNT(*) FROM queue_entries q WHERE q.department_id = d.id AND q.token_date = CURDATE()) AS today_count,
            (SELECT COUNT(*) FROM doctors doc WHERE doc.department_id = d.id) AS doctor_count,
            (SELECT COUNT(*) FROM doctors doc JOIN users u ON u.id = doc.user_id
              WHERE doc.department_id = d.id AND doc.is_available = 1 AND u.is_active = 1) AS available_doctor_count,
            (SELECT q.token_id FROM queue_entries q WHERE q.department_id = d.id AND q.status = 'IN_CONSULTATION'
              ORDER BY q.called_time DESC, q.id DESC LIMIT 1) AS in_consultation_token
       FROM departments d ${where}
      ORDER BY d.name ASC`
  );
  return rows;
}

export async function findById(id) {
  const rows = await query('SELECT * FROM departments WHERE id = ? LIMIT 1', [id]);
  return rows[0] ?? null;
}

export async function findByCode(code) {
  const rows = await query('SELECT * FROM departments WHERE code = ? LIMIT 1', [code]);
  return rows[0] ?? null;
}

export async function findByIdForUpdate(conn, id) {
  const [rows] = await conn.execute('SELECT * FROM departments WHERE id = ? FOR UPDATE', [id]);
  return rows[0] ?? null;
}

export async function codeExists(code, excludeId = 0) {
  const rows = await query('SELECT id FROM departments WHERE code = ? AND id <> ? LIMIT 1', [code, excludeId]);
  return rows.length > 0;
}

export async function nameExists(name, excludeId = 0) {
  const rows = await query('SELECT id FROM departments WHERE name = ? AND id <> ? LIMIT 1', [name, excludeId]);
  return rows.length > 0;
}

export async function create(conn, { code, name, description = null, location = null }) {
  const [result] = await conn.execute(
    'INSERT INTO departments (code, name, description, location, is_active) VALUES (?, ?, ?, ?, 1)',
    [code, name, description, location]
  );
  return result.insertId;
}

export async function update(conn, id, fields) {
  const built = buildUpdate(fields, UPDATE_COLUMNS);
  if (!built) return 0;
  const [result] = await conn.execute(`UPDATE departments SET ${built.clause} WHERE id = ?`, [...built.params, id]);
  return result.affectedRows;
}

/** Active queue entries (WAITING / CALLED / IN_CONSULTATION) blocking deactivation. */
export async function countActiveQueueEntries(conn, departmentId) {
  const [rows] = await conn.execute(
    `SELECT COUNT(*) AS total FROM queue_entries
      WHERE department_id = ? AND status IN ('WAITING','CALLED','IN_CONSULTATION')`,
    [departmentId]
  );
  return Number(rows[0].total);
}

/** Upcoming appointments with doctors of this department. */
export async function countUpcomingAppointments(conn, departmentId) {
  const [rows] = await conn.execute(
    `SELECT COUNT(*) AS total
       FROM appointments a JOIN doctors doc ON doc.id = a.doctor_id
      WHERE doc.department_id = ? AND a.status IN ('BOOKED','CHECKED_IN') AND a.appointment_date >= CURDATE()`,
    [departmentId]
  );
  return Number(rows[0].total);
}

export async function listIds() {
  const rows = await query('SELECT id FROM departments ORDER BY id ASC');
  return rows.map((r) => Number(r.id));
}

export async function listActive() {
  return query('SELECT id, code, name, description, location, is_active FROM departments WHERE is_active = 1 ORDER BY name ASC');
}
