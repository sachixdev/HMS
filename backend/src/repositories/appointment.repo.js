// Repository: appointments (SQL only, parameterised).
import { query } from '../config/database.js';
import { buildUpdate } from './helpers.js';
import { likePattern } from '../utils/pagination.js';

const UPDATE_COLUMNS = {
  status: 'status',
  appointmentDate: 'appointment_date',
  appointmentTime: 'appointment_time',
  durationMinutes: 'duration_minutes',
  reason: 'reason',
  approvedBy: 'approved_by',
  approvedAt: 'approved_at',
  checkedInAt: 'checked_in_at',
  cancelledBy: 'cancelled_by',
  cancelledAt: 'cancelled_at',
  cancellationReason: 'cancellation_reason',
  bookedBy: 'booked_by',
};

const BASE_SELECT = `
  SELECT a.id, a.appointment_code, a.patient_id, a.doctor_id, a.appointment_date, a.appointment_time,
         a.duration_minutes, a.reason, a.status, a.booked_by, a.approved_by, a.approved_at,
         a.checked_in_at, a.cancelled_by, a.cancelled_at, a.cancellation_reason, a.created_at, a.updated_at,
         p.patient_code, p.full_name AS patient_name, p.phone AS patient_phone,
         doc.full_name AS doctor_name, doc.department_id, doc.room_number AS doctor_room,
         dep.code AS department_code, dep.name AS department_name,
         bu.full_name AS booked_by_name, cu.full_name AS cancelled_by_name
    FROM appointments a
    JOIN patients p ON p.id = a.patient_id
    JOIN doctors doc ON doc.id = a.doctor_id
    JOIN departments dep ON dep.id = doc.department_id
    LEFT JOIN users bu ON bu.id = a.booked_by
    LEFT JOIN users cu ON cu.id = a.cancelled_by`;

export async function create(conn, data) {
  const [result] = await conn.execute(
    `INSERT INTO appointments
       (appointment_code, patient_id, doctor_id, appointment_date, appointment_time, duration_minutes,
        reason, status, booked_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      data.appointmentCode,
      data.patientId,
      data.doctorId,
      data.appointmentDate,
      data.appointmentTime,
      data.durationMinutes,
      data.reason ?? null,
      data.status ?? 'BOOKED',
      data.bookedBy ?? null,
    ]
  );
  return result.insertId;
}

export async function findById(id) {
  const rows = await query(`${BASE_SELECT} WHERE a.id = ? LIMIT 1`, [id]);
  return rows[0] ?? null;
}

export async function lockById(conn, id) {
  const [rows] = await conn.execute('SELECT * FROM appointments WHERE id = ? FOR UPDATE', [id]);
  return rows[0] ?? null;
}

export async function update(conn, id, fields) {
  const built = buildUpdate(fields, UPDATE_COLUMNS);
  if (!built) return 0;
  const [result] = await conn.execute(`UPDATE appointments SET ${built.clause} WHERE id = ?`, [...built.params, id]);
  return result.affectedRows;
}

export async function list({ date, doctorId, patientId, status, search, page, limit }) {
  const where = [];
  const params = [];
  if (date) {
    where.push('a.appointment_date = ?');
    params.push(date);
  }
  if (doctorId) {
    where.push('a.doctor_id = ?');
    params.push(doctorId);
  }
  if (patientId) {
    where.push('a.patient_id = ?');
    params.push(patientId);
  }
  if (status) {
    where.push('a.status = ?');
    params.push(status);
  }
  if (search) {
    where.push('(a.appointment_code LIKE ? OR p.patient_code LIKE ? OR p.full_name LIKE ? OR doc.full_name LIKE ?)');
    const pattern = likePattern(search);
    params.push(pattern, pattern, pattern, pattern);
  }
  const whereSql = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
  const countRows = await query(
    `SELECT COUNT(*) AS total
       FROM appointments a
       JOIN patients p ON p.id = a.patient_id
       JOIN doctors doc ON doc.id = a.doctor_id
       ${whereSql}`,
    params
  );
  const offset = (page - 1) * limit;
  const rows = await query(
    `${BASE_SELECT} ${whereSql}
      ORDER BY a.appointment_date ASC, a.appointment_time ASC, a.id ASC
      LIMIT ${Number(limit)} OFFSET ${Number(offset)}`,
    params
  );
  return { rows, total: Number(countRows[0].total) };
}

/** Overlapping active appointment for the same doctor, if any. */
export async function findOverlap(conn, { doctorId, date, startTime, durationMinutes, excludeId = 0 }) {
  const [rows] = await conn.execute(
    `SELECT id, appointment_code, appointment_time, duration_minutes, status
       FROM appointments
      WHERE doctor_id = ? AND appointment_date = ? AND status IN ('PENDING','BOOKED','CHECKED_IN') AND id <> ?
        AND appointment_time < ADDTIME(?, SEC_TO_TIME(? * 60))
        AND ADDTIME(appointment_time, SEC_TO_TIME(duration_minutes * 60)) > ?
      LIMIT 1`,
    [doctorId, date, excludeId, startTime, durationMinutes, startTime]
  );
  return rows[0] ?? null;
}
