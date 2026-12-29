// Repository: doctor profiles and weekly schedules (SQL only, parameterised).
import { query } from '../config/database.js';
import { buildUpdate } from './helpers.js';
import { likePattern } from '../utils/pagination.js';

const UPDATE_COLUMNS = {
  departmentId: 'department_id',
  specialization: 'specialization',
  licenseNumber: 'license_number',
  roomNumber: 'room_number',
  isAvailable: 'is_available',
};

const BASE_SELECT = `
  SELECT d.id, d.user_id, d.department_id, dep.code AS department_code, dep.name AS department_name,
         dep.is_active AS department_active, u.full_name, u.email, u.phone, u.is_active AS user_active,
         d.specialization, d.license_number, d.room_number, d.is_available, d.created_at, d.updated_at
    FROM doctors d
    JOIN users u ON u.id = d.user_id
    JOIN departments dep ON dep.id = d.department_id`;

export async function findById(id) {
  const rows = await query(`${BASE_SELECT} WHERE d.id = ? LIMIT 1`, [id]);
  return rows[0] ?? null;
}

export async function findByUserId(userId) {
  const rows = await query(`${BASE_SELECT} WHERE d.user_id = ? LIMIT 1`, [userId]);
  return rows[0] ?? null;
}

export async function lockById(conn, id) {
  const [rows] = await conn.execute('SELECT * FROM doctors WHERE id = ? FOR UPDATE', [id]);
  return rows[0] ?? null;
}

export async function licenseExists(licenseNumber, excludeId = 0) {
  const rows = await query('SELECT id FROM doctors WHERE license_number = ? AND id <> ? LIMIT 1', [licenseNumber, excludeId]);
  return rows.length > 0;
}

export async function create(conn, { userId, departmentId, specialization, licenseNumber, roomNumber = null, isAvailable = true }) {
  const [result] = await conn.execute(
    `INSERT INTO doctors (user_id, department_id, specialization, license_number, room_number, is_available)
     VALUES (?, ?, ?, ?, ?, ?)`,
    [userId, departmentId, specialization, licenseNumber, roomNumber, isAvailable ? 1 : 0]
  );
  return result.insertId;
}

export async function update(conn, id, fields) {
  const built = buildUpdate(fields, UPDATE_COLUMNS);
  if (!built) return 0;
  const [result] = await conn.execute(`UPDATE doctors SET ${built.clause} WHERE id = ?`, [...built.params, id]);
  return result.affectedRows;
}

export async function list({ departmentId, available, search, page, limit }) {
  const where = [];
  const params = [];
  if (departmentId) {
    where.push('d.department_id = ?');
    params.push(departmentId);
  }
  if (available !== undefined) {
    where.push('d.is_available = ?');
    params.push(available ? 1 : 0);
  }
  if (search) {
    where.push('(u.full_name LIKE ? OR d.specialization LIKE ?)');
    const pattern = likePattern(search);
    params.push(pattern, pattern);
  }
  const whereSql = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
  const countRows = await query(
    `SELECT COUNT(*) AS total FROM doctors d JOIN users u ON u.id = d.user_id ${whereSql}`,
    params
  );
  const offset = (page - 1) * limit;
  const rows = await query(
    `${BASE_SELECT} ${whereSql} ORDER BY u.full_name ASC LIMIT ${Number(limit)} OFFSET ${Number(offset)}`,
    params
  );
  return { rows, total: Number(countRows[0].total) };
}

export async function schedules(doctorId, conn = null) {
  const sql = `SELECT id, doctor_id, day_of_week, start_time, end_time, slot_minutes, is_active
                 FROM doctor_schedules WHERE doctor_id = ? ORDER BY day_of_week ASC, start_time ASC`;
  if (conn) {
    const [rows] = await conn.execute(sql, [doctorId]);
    return rows;
  }
  return query(sql, [doctorId]);
}

export async function activeWindowsForDay(conn, doctorId, dayOfWeek) {
  const sql = `SELECT start_time, end_time, slot_minutes FROM doctor_schedules
                WHERE doctor_id = ? AND day_of_week = ? AND is_active = 1 ORDER BY start_time ASC`;
  if (conn) {
    const [rows] = await conn.execute(sql, [doctorId, dayOfWeek]);
    return rows;
  }
  return query(sql, [doctorId, dayOfWeek]);
}

/** Current database date ('YYYY-MM-DD') and time ('YYYY-MM-DD HH:MM:SS'). */
export async function nowInfo() {
  const rows = await query("SELECT DATE_FORMAT(CURDATE(), '%Y-%m-%d') AS today, NOW() AS now");
  return rows[0];
}

/** Replace the full weekly schedule for a doctor inside a transaction. */
export async function replaceSchedules(conn, doctorId, windows) {
  await conn.execute('DELETE FROM doctor_schedules WHERE doctor_id = ?', [doctorId]);
  for (const w of windows) {
    await conn.execute(
      `INSERT INTO doctor_schedules (doctor_id, day_of_week, start_time, end_time, slot_minutes, is_active)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [doctorId, w.dayOfWeek, w.startTime, w.endTime, w.slotMinutes ?? 15, w.isActive === false ? 0 : 1]
    );
  }
  return schedules(doctorId, conn);
}

export async function appointmentsOnDate(conn, doctorId, date) {
  const sql = `SELECT id, appointment_time, duration_minutes, status FROM appointments
                WHERE doctor_id = ? AND appointment_date = ? AND status IN ('BOOKED','CHECKED_IN')
                ORDER BY appointment_time ASC`;
  if (conn) {
    const [rows] = await conn.execute(sql, [doctorId, date]);
    return rows;
  }
  return query(sql, [doctorId, date]);
}
