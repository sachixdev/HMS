// Repository: medical records (SQL only, parameterised). Access is restricted to
// authorised clinical staff by the route middleware and record service.
import { query } from '../config/database.js';
import { buildUpdate } from './helpers.js';

const UPDATE_COLUMNS = {
  recordType: 'record_type',
  title: 'title',
  content: 'content',
  bloodPressure: 'blood_pressure',
  temperatureC: 'temperature_c',
  pulseBpm: 'pulse_bpm',
  weightKg: 'weight_kg',
  heightCm: 'height_cm',
};

const BASE_SELECT = `
  SELECT r.id, r.visit_id, r.doctor_id, r.record_type, r.title, r.content, r.blood_pressure,
         r.temperature_c, r.pulse_bpm, r.weight_kg, r.height_cm, r.created_by, r.created_at, r.updated_at,
         v.patient_id, v.visit_code, p.patient_code, p.full_name AS patient_name,
         du.full_name AS doctor_name, doc.department_id AS doctor_department_id,
         cu.full_name AS created_by_name
    FROM medical_records r
    JOIN visits v ON v.id = r.visit_id
    JOIN patients p ON p.id = v.patient_id
    LEFT JOIN doctors doc ON doc.id = r.doctor_id
    LEFT JOIN users du ON du.id = doc.user_id
    JOIN users cu ON cu.id = r.created_by`;

export async function create(conn, data) {
  const [result] = await conn.execute(
    `INSERT INTO medical_records
       (visit_id, doctor_id, record_type, title, content, blood_pressure, temperature_c, pulse_bpm,
        weight_kg, height_cm, created_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      data.visitId,
      data.doctorId ?? null,
      data.recordType,
      data.title,
      data.content,
      data.bloodPressure ?? null,
      data.temperatureC ?? null,
      data.pulseBpm ?? null,
      data.weightKg ?? null,
      data.heightCm ?? null,
      data.createdBy,
    ]
  );
  return result.insertId;
}

export async function findById(id) {
  const rows = await query(`${BASE_SELECT} WHERE r.id = ? LIMIT 1`, [id]);
  return rows[0] ?? null;
}

export async function update(conn, id, fields) {
  const built = buildUpdate(fields, UPDATE_COLUMNS);
  if (!built) return 0;
  const [result] = await conn.execute(`UPDATE medical_records SET ${built.clause} WHERE id = ?`, [...built.params, id]);
  return result.affectedRows;
}

export async function list({ visitId, patientId, recordType, doctorAccess, page, limit }) {
  const where = [];
  const params = [];
  if (visitId) {
    where.push('r.visit_id = ?');
    params.push(visitId);
  }
  if (patientId) {
    where.push('v.patient_id = ?');
    params.push(patientId);
  }
  if (recordType) {
    where.push('r.record_type = ?');
    params.push(recordType);
  }
  if (doctorAccess) {
    if (doctorAccess.departmentId) {
      where.push('(r.created_by = ? OR doc.department_id = ?)');
      params.push(doctorAccess.userId, doctorAccess.departmentId);
    } else {
      where.push('r.created_by = ?');
      params.push(doctorAccess.userId);
    }
  }
  const whereSql = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
  const countRows = await query(
    `SELECT COUNT(*) AS total
       FROM medical_records r
       JOIN visits v ON v.id = r.visit_id
       LEFT JOIN doctors doc ON doc.id = r.doctor_id
       ${whereSql}`,
    params
  );
  const offset = (page - 1) * limit;
  const rows = await query(
    `${BASE_SELECT} ${whereSql} ORDER BY r.created_at DESC, r.id DESC LIMIT ${Number(limit)} OFFSET ${Number(offset)}`,
    params
  );
  return { rows, total: Number(countRows[0].total) };
}
