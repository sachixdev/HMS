// Repository: visits (SQL only, parameterised).
import { query } from '../config/database.js';
import { buildUpdate } from './helpers.js';

const BASE_SELECT = `
  SELECT v.id, v.visit_code, v.patient_id, v.appointment_id, v.visit_date, v.chief_complaint, v.status,
         v.created_by, v.created_at, v.updated_at, v.closed_at,
         p.patient_code, p.full_name AS patient_name, p.phone AS patient_phone,
         a.appointment_code, a.status AS appointment_status,
         cu.full_name AS created_by_name
    FROM visits v
    JOIN patients p ON p.id = v.patient_id
    LEFT JOIN appointments a ON a.id = v.appointment_id
    LEFT JOIN users cu ON cu.id = v.created_by`;

export async function create(conn, { visitCode, patientId, appointmentId = null, visitDate, chiefComplaint = null, createdBy = null }) {
  const [result] = await conn.execute(
    `INSERT INTO visits (visit_code, patient_id, appointment_id, visit_date, chief_complaint, status, created_by)
     VALUES (?, ?, ?, ?, ?, 'OPEN', ?)`,
    [visitCode, patientId, appointmentId, visitDate, chiefComplaint, createdBy]
  );
  return result.insertId;
}

export async function findById(id) {
  const rows = await query(`${BASE_SELECT} WHERE v.id = ? LIMIT 1`, [id]);
  return rows[0] ?? null;
}

export async function lockById(conn, id) {
  const [rows] = await conn.execute('SELECT * FROM visits WHERE id = ? FOR UPDATE', [id]);
  return rows[0] ?? null;
}

export async function findByAppointmentId(conn, appointmentId) {
  const [rows] = await conn.execute('SELECT id, visit_code, appointment_id FROM visits WHERE appointment_id = ? LIMIT 1', [appointmentId]);
  return rows[0] ?? null;
}

export async function update(conn, id, fields) {
  const built = buildUpdate(fields, { status: 'status', closedAt: 'closed_at' });
  if (!built) return 0;
  const [result] = await conn.execute(`UPDATE visits SET ${built.clause} WHERE id = ?`, [...built.params, id]);
  return result.affectedRows;
}

export async function close(conn, id) {
  const [result] = await conn.execute("UPDATE visits SET status = 'CLOSED', closed_at = NOW() WHERE id = ? AND status = 'OPEN'", [id]);
  return result.affectedRows;
}

export async function countActiveEntries(conn, visitId) {
  const [rows] = await conn.execute(
    `SELECT COUNT(*) AS total FROM queue_entries
      WHERE visit_id = ? AND status IN ('WAITING','CALLED','IN_CONSULTATION')`,
    [visitId]
  );
  return Number(rows[0].total);
}

export async function entriesByVisit(visitId) {
  return query(
    `SELECT q.id, q.token_id, q.token_number, q.token_date, q.visit_id, q.department_id,
            d.code AS department_code, d.name AS department_name, q.priority_level,
            pl.name AS priority_name, q.status, q.arrival_sequence, q.check_in_time, q.called_time,
            q.consultation_start_time, q.completion_time, q.assigned_doctor_id,
            du.full_name AS assigned_doctor_name
       FROM queue_entries q
       JOIN departments d ON d.id = q.department_id
       JOIN priority_levels pl ON pl.level = q.priority_level
       LEFT JOIN doctors doc ON doc.id = q.assigned_doctor_id
       LEFT JOIN users du ON du.id = doc.user_id
      WHERE q.visit_id = ?
      ORDER BY q.check_in_time ASC, q.id ASC`,
    [visitId]
  );
}

export async function recordsByVisit(visitId) {
  return query(
    `SELECT id, visit_id, doctor_id, record_type, title, created_by, created_at, updated_at
       FROM medical_records WHERE visit_id = ? ORDER BY created_at ASC, id ASC`,
    [visitId]
  );
}

export async function list({ status, date, patientId, page, limit }) {
  const where = [];
  const params = [];
  if (status) {
    where.push('v.status = ?');
    params.push(status);
  }
  if (date) {
    where.push('v.visit_date = ?');
    params.push(date);
  }
  if (patientId) {
    where.push('v.patient_id = ?');
    params.push(patientId);
  }
  const whereSql = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
  const countRows = await query(`SELECT COUNT(*) AS total FROM visits v ${whereSql}`, params);
  const offset = (page - 1) * limit;
  const rows = await query(
    `${BASE_SELECT} ${whereSql} ORDER BY v.visit_date DESC, v.id DESC LIMIT ${Number(limit)} OFFSET ${Number(offset)}`,
    params
  );
  return { rows, total: Number(countRows[0].total) };
}
