// Repository: patient master records (SQL only, parameterised).
import { query } from '../config/database.js';
import { buildUpdate, placeholders } from './helpers.js';
import { likePattern } from '../utils/pagination.js';

const UPDATE_COLUMNS = {
  fullName: 'full_name',
  dateOfBirth: 'date_of_birth',
  gender: 'gender',
  phone: 'phone',
  email: 'email',
  address: 'address',
  bloodGroup: 'blood_group',
  emergencyContactName: 'emergency_contact_name',
  emergencyContactPhone: 'emergency_contact_phone',
};

const BASE_SELECT = `
  SELECT p.id, p.user_id, p.patient_code, p.full_name, p.date_of_birth, p.gender, p.phone, p.email, p.address,
         p.blood_group, p.emergency_contact_name, p.emergency_contact_phone, p.created_by,
         p.created_at, p.updated_at, u.full_name AS created_by_name
    FROM patients p
    LEFT JOIN users u ON u.id = p.created_by`;

export async function create(conn, data) {
  const [result] = await conn.execute(
    `INSERT INTO patients
       (user_id, patient_code, full_name, date_of_birth, gender, phone, email, address, blood_group,
        emergency_contact_name, emergency_contact_phone, created_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      data.userId ?? null,
      data.patientCode,
      data.fullName,
      data.dateOfBirth,
      data.gender,
      data.phone,
      data.email ?? null,
      data.address ?? null,
      data.bloodGroup ?? 'UNKNOWN',
      data.emergencyContactName ?? null,
      data.emergencyContactPhone ?? null,
      data.createdBy ?? null,
    ]
  );
  return result.insertId;
}

export async function findById(id) {
  const rows = await query(`${BASE_SELECT} WHERE p.id = ? LIMIT 1`, [id]);
  return rows[0] ?? null;
}

export async function findByUserId(userId) {
  const rows = await query(`${BASE_SELECT} WHERE p.user_id = ? LIMIT 1`, [userId]);
  return rows[0] ?? null;
}

/** Duplicate candidate by phone, e-mail or (full name + date of birth). */
export async function findDuplicate(conn, { phone, email, fullName, dateOfBirth, excludeId = 0 }) {
  const run = conn ? conn.execute.bind(conn) : null;
  const sql = `SELECT id, patient_code, full_name, phone, email, date_of_birth
                 FROM patients
                WHERE id <> ? AND (phone = ? OR (? <> '' AND email = ?) OR (full_name = ? AND date_of_birth = ?))
                LIMIT 1`;
  const params = [excludeId, phone, email ?? '', email ?? '', fullName, dateOfBirth];
  const rows = run ? (await run(sql, params))[0] : await query(sql, params);
  return rows[0] ?? null;
}

export async function update(conn, id, fields) {
  const built = buildUpdate(fields, UPDATE_COLUMNS);
  if (!built) return 0;
  const [result] = await conn.execute(`UPDATE patients SET ${built.clause} WHERE id = ?`, [...built.params, id]);
  return result.affectedRows;
}

export async function lockById(conn, id) {
  const [rows] = await conn.execute('SELECT * FROM patients WHERE id = ? FOR UPDATE', [id]);
  return rows[0] ?? null;
}

function buildListFilters({ search, gender, bloodGroup }) {
  const where = [];
  const params = [];
  if (search) {
    where.push('(p.patient_code LIKE ? OR p.full_name LIKE ? OR p.phone LIKE ? OR p.email LIKE ?)');
    const pattern = likePattern(search);
    params.push(pattern, pattern, pattern, pattern);
  }
  if (gender) {
    where.push('p.gender = ?');
    params.push(gender);
  }
  if (bloodGroup) {
    where.push('p.blood_group = ?');
    params.push(bloodGroup);
  }
  return { whereSql: where.length > 0 ? `WHERE ${where.join(' AND ')}` : '', params };
}

export async function list({ search, gender, bloodGroup, page, limit }) {
  const { whereSql, params } = buildListFilters({ search, gender, bloodGroup });
  const countRows = await query(`SELECT COUNT(*) AS total FROM patients p ${whereSql}`, params);
  const offset = (page - 1) * limit;
  const rows = await query(
    `${BASE_SELECT} ${whereSql} ORDER BY p.full_name ASC, p.id ASC LIMIT ${Number(limit)} OFFSET ${Number(offset)}`,
    params
  );
  return { rows, total: Number(countRows[0].total) };
}

/** Visit history for one patient with the linked appointment code. */
export async function visitsByPatient(patientId, { page, limit }) {
  const countRows = await query('SELECT COUNT(*) AS total FROM visits WHERE patient_id = ?', [patientId]);
  const offset = (page - 1) * limit;
  const visits = await query(
    `SELECT v.id, v.visit_code, v.visit_date, v.chief_complaint, v.status, v.created_at, v.closed_at,
            v.appointment_id, a.appointment_code
       FROM visits v
       LEFT JOIN appointments a ON a.id = v.appointment_id
      WHERE v.patient_id = ?
      ORDER BY v.visit_date DESC, v.id DESC
      LIMIT ${Number(limit)} OFFSET ${Number(offset)}`,
    [patientId]
  );
  const visitIds = visits.map((v) => v.id);
  let entries = [];
  if (visitIds.length > 0) {
    entries = await query(
      `SELECT q.id, q.token_id, q.token_number, q.token_date, q.visit_id, q.department_id,
              d.code AS department_code, d.name AS department_name, q.priority_level,
              pl.name AS priority_name, q.status, q.check_in_time, q.called_time,
              q.consultation_start_time, q.completion_time, q.assigned_doctor_id,
              doc.full_name AS assigned_doctor_name, doc.room_number AS assigned_doctor_room
         FROM queue_entries q
         JOIN departments d ON d.id = q.department_id
         JOIN priority_levels pl ON pl.level = q.priority_level
         LEFT JOIN doctors doc ON doc.id = q.assigned_doctor_id
        WHERE q.visit_id IN (${placeholders(visitIds.length)})
        ORDER BY q.check_in_time ASC, q.id ASC`,
      visitIds
    );
  }
  return { visits, entries, total: Number(countRows[0].total) };
}

/** Appointment history for one patient. */
export async function appointmentsByPatient(patientId, { page, limit }) {
  const countRows = await query('SELECT COUNT(*) AS total FROM appointments WHERE patient_id = ?', [patientId]);
  const offset = (page - 1) * limit;
  const rows = await query(
    `SELECT a.id, a.appointment_code, a.appointment_date, a.appointment_time, a.duration_minutes,
            a.status, a.reason, a.doctor_id, doc.full_name AS doctor_name,
            doc.room_number AS doctor_room, dep.code AS department_code, dep.name AS department_name
       FROM appointments a
       JOIN doctors doc ON doc.id = a.doctor_id
       JOIN departments dep ON dep.id = doc.department_id
      WHERE a.patient_id = ?
      ORDER BY a.appointment_date DESC, a.appointment_time DESC, a.id DESC
      LIMIT ${Number(limit)} OFFSET ${Number(offset)}`,
    [patientId]
  );
  return { rows, total: Number(countRows[0].total) };
}
