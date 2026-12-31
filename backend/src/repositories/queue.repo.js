// Repository: queue entries, priority history and priority levels (SQL only, parameterised).
// Scheduling order is NEVER computed here or in any SQL ORDER BY: the C++ Max Heap
// (via the engine service) decides who is served next. Queries below only read or
// write persistent state.
import { query } from '../config/database.js';
import { buildUpdate, placeholders, toNumber } from './helpers.js';

const UPDATE_COLUMNS = {
  status: 'status',
  priorityLevel: 'priority_level',
  priorityReason: 'priority_reason',
  prioritySetBy: 'priority_set_by',
  calledTime: 'called_time',
  consultationStartTime: 'consultation_start_time',
  completionTime: 'completion_time',
  assignedDoctorId: 'assigned_doctor_id',
  transferredToEntryId: 'transferred_to_entry_id',
  checkInTime: 'check_in_time',
};

const ENTRY_SELECT = `
  SELECT q.id, q.token_id, q.token_number, q.token_date, q.visit_id, q.department_id, q.priority_level,
         q.arrival_sequence, q.status, q.check_in_time, q.called_time, q.consultation_start_time,
         q.completion_time, q.assigned_doctor_id, q.priority_reason, q.priority_set_by,
         q.transferred_to_entry_id, q.created_by, q.updated_at,
         v.patient_id, v.visit_code, v.chief_complaint, v.status AS visit_status,
         p.patient_code, p.full_name AS patient_name,
         d.code AS department_code, d.name AS department_name, d.is_active AS department_active,
         pl.name AS priority_name, pl.color AS priority_color,
         doc.full_name AS assigned_doctor_name, doc.room_number AS assigned_doctor_room,
         q2.token_id AS transferred_to_token_id
    FROM queue_entries q
    JOIN visits v ON v.id = q.visit_id
    JOIN patients p ON p.id = v.patient_id
    JOIN departments d ON d.id = q.department_id
    JOIN priority_levels pl ON pl.level = q.priority_level
    LEFT JOIN doctors doc ON doc.id = q.assigned_doctor_id
    LEFT JOIN queue_entries q2 ON q2.id = q.transferred_to_entry_id`;

// ------------------------------------------------------------------- writes
export async function nextTokenNumber(conn, departmentId, date) {
  const [rows] = await conn.execute(
    'SELECT COALESCE(MAX(token_number), 0) + 1 AS next FROM queue_entries WHERE department_id = ? AND token_date = ?',
    [departmentId, date]
  );
  return Number(rows[0].next);
}

export async function insertEntry(conn, e) {
  const [result] = await conn.execute(
    `INSERT INTO queue_entries
       (token_id, token_number, token_date, visit_id, department_id, priority_level, arrival_sequence,
        status, check_in_time, called_time, consultation_start_time, completion_time, assigned_doctor_id,
        priority_reason, priority_set_by, transferred_to_entry_id, created_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      e.tokenId,
      e.tokenNumber,
      e.tokenDate,
      e.visitId,
      e.departmentId,
      e.priorityLevel,
      e.arrivalSequence,
      e.status ?? 'WAITING',
      e.checkInTime,
      e.calledTime ?? null,
      e.consultationStartTime ?? null,
      e.completionTime ?? null,
      e.assignedDoctorId ?? null,
      e.priorityReason ?? null,
      e.prioritySetBy ?? null,
      e.transferredToEntryId ?? null,
      e.createdBy ?? null,
    ]
  );
  return result.insertId;
}

export async function updateEntry(conn, id, fields) {
  const built = buildUpdate(fields, UPDATE_COLUMNS);
  if (!built) return 0;
  const [result] = await conn.execute(`UPDATE queue_entries SET ${built.clause} WHERE id = ?`, [...built.params, id]);
  return result.affectedRows;
}

export async function insertHistory(conn, h) {
  const [result] = await conn.execute(
    `INSERT INTO priority_change_history
       (queue_entry_id, previous_priority, new_priority, change_type, reason, clinical_authorizer, is_demo_scenario, changed_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      h.queueEntryId,
      h.previousPriority ?? null,
      h.newPriority,
      h.changeType,
      h.reason,
      h.clinicalAuthorizer ?? null,
      h.isDemoScenario ? 1 : 0,
      h.changedBy,
    ]
  );
  return result.insertId;
}

// -------------------------------------------------------------------- reads
export async function findById(id) {
  const rows = await query(`${ENTRY_SELECT} WHERE q.id = ? LIMIT 1`, [id]);
  return rows[0] ?? null;
}

export async function findByTokenId(tokenId) {
  const rows = await query(`${ENTRY_SELECT} WHERE q.token_id = ? LIMIT 1`, [tokenId]);
  return rows[0] ?? null;
}

export async function lockById(conn, id) {
  const [rows] = await conn.execute('SELECT * FROM queue_entries WHERE id = ? FOR UPDATE', [id]);
  return rows[0] ?? null;
}

export async function lockByTokenId(conn, tokenId) {
  const [rows] = await conn.execute('SELECT * FROM queue_entries WHERE token_id = ? FOR UPDATE', [tokenId]);
  return rows[0] ?? null;
}

export async function findActiveByVisitAndDepartment(conn, visitId, departmentId) {
  const [rows] = await conn.execute(
    `SELECT id, token_id, status FROM queue_entries
      WHERE visit_id = ? AND department_id = ? AND status IN ('WAITING','CALLED','IN_CONSULTATION') LIMIT 1`,
    [visitId, departmentId]
  );
  return rows[0] ?? null;
}

export async function findActiveByPatientAndDepartment(conn, patientId, departmentId) {
  const [rows] = await conn.execute(
    `SELECT q.id, q.token_id, q.status
       FROM queue_entries q
       JOIN visits v ON v.id = q.visit_id
      WHERE v.patient_id = ? AND q.department_id = ?
        AND q.status IN ('WAITING','CALLED','IN_CONSULTATION')
      ORDER BY q.id DESC LIMIT 1`,
    [patientId, departmentId]
  );
  return rows[0] ?? null;
}

export async function listByTokenIds(tokenIds) {
  if (tokenIds.length === 0) return [];
  return query(`${ENTRY_SELECT} WHERE q.token_id IN (${placeholders(tokenIds.length)})`, tokenIds);
}

const STATUS_ORDER = {
  called_time_desc: 'q.called_time DESC, q.id DESC',
  consultation_start_asc: 'q.consultation_start_time ASC, q.id ASC',
  completion_desc: 'q.completion_time DESC, q.id DESC',
};

export async function listByDepartmentAndStatus(departmentId, statuses, orderBy = 'called_time_desc') {
  if (statuses.length === 0) return [];
  const order = STATUS_ORDER[orderBy] ?? STATUS_ORDER.called_time_desc;
  return query(
    `${ENTRY_SELECT} WHERE q.department_id = ? AND q.status IN (${placeholders(statuses.length)}) ORDER BY ${order}`,
    [departmentId, ...statuses]
  );
}

export async function lastCalled(departmentId) {
  const rows = await query(
    `${ENTRY_SELECT} WHERE q.department_id = ? AND q.called_time IS NOT NULL ORDER BY q.called_time DESC, q.id DESC LIMIT 1`,
    [departmentId]
  );
  return rows[0] ?? null;
}

export async function countWaiting(departmentId) {
  const rows = await query(
    "SELECT COUNT(*) AS total FROM queue_entries WHERE department_id = ? AND status = 'WAITING'",
    [departmentId]
  );
  return toNumber(rows[0].total);
}

/** Waiting counts grouped by department (for engine stats cross-checks and the DSA view). */
export async function countWaitingByDepartment() {
  const rows = await query(
    "SELECT department_id, COUNT(*) AS waiting FROM queue_entries WHERE status = 'WAITING' GROUP BY department_id"
  );
  return rows.map((r) => ({ departmentId: Number(r.department_id), waiting: toNumber(r.waiting) }));
}

/** WAITING rows for one department in persistent arrival order (input for engine rebuild only). */
export async function listWaitingForRebuild(departmentId) {
  return query(
    `SELECT q.token_id, q.token_number, q.visit_id, v.patient_id, q.department_id, q.priority_level, q.arrival_sequence
       FROM queue_entries q JOIN visits v ON v.id = q.visit_id
      WHERE q.department_id = ? AND q.status = 'WAITING'
      ORDER BY q.arrival_sequence ASC`,
    [departmentId]
  );
}

/** WAITING rows for all departments (authoritative input for engine rebuild/reconciliation). */
export async function listAllWaitingForRebuild() {
  return query(
    `SELECT q.token_id, q.token_number, q.visit_id, v.patient_id, q.department_id, q.priority_level, q.arrival_sequence
       FROM queue_entries q JOIN visits v ON v.id = q.visit_id
      WHERE q.status = 'WAITING'
      ORDER BY q.department_id ASC, q.arrival_sequence ASC`
  );
}

export async function priorityHistory(entryId) {
  return query(
    `SELECT h.id, h.queue_entry_id, h.previous_priority, pp.name AS previous_priority_name,
            h.new_priority, np.name AS new_priority_name, h.change_type, h.reason,
            h.clinical_authorizer, h.is_demo_scenario,
            h.changed_by, u.full_name AS changed_by_name, h.changed_at
       FROM priority_change_history h
       LEFT JOIN priority_levels pp ON pp.level = h.previous_priority
       JOIN priority_levels np ON np.level = h.new_priority
       JOIN users u ON u.id = h.changed_by
      WHERE h.queue_entry_id = ?
      ORDER BY h.changed_at DESC, h.id DESC`,
    [entryId]
  );
}

export async function findActiveByPatient(patientId) {
  return query(
    `${ENTRY_SELECT}
      WHERE v.patient_id = ? AND q.status IN ('WAITING','CALLED','IN_CONSULTATION')
      ORDER BY q.check_in_time DESC, q.id DESC`,
    [patientId]
  );
}

export async function listConsultations({ status, departmentId, date, page = 1, limit = 25 }) {
  const where = ["q.status IN ('CALLED','IN_CONSULTATION','COMPLETED')"];
  const params = [];
  if (status) {
    where.push('q.status = ?');
    params.push(status);
  }
  if (departmentId) {
    where.push('q.department_id = ?');
    params.push(departmentId);
  }
  if (date) {
    where.push('q.token_date = ?');
    params.push(date);
  }
  const whereSql = `WHERE ${where.join(' AND ')}`;
  const countRows = await query(`SELECT COUNT(*) AS total FROM queue_entries q ${whereSql}`, params);
  const offset = (page - 1) * limit;
  const rows = await query(
    `${ENTRY_SELECT} ${whereSql} ORDER BY COALESCE(q.completion_time, q.consultation_start_time, q.called_time) DESC, q.id DESC LIMIT ${Number(limit)} OFFSET ${Number(offset)}`,
    params
  );
  return { rows, total: Number(countRows[0].total) };
}

export async function listEmergencyActive() {
  return query(
    `${ENTRY_SELECT}
      WHERE q.priority_level >= 4 AND q.status IN ('WAITING','CALLED','IN_CONSULTATION')
      ORDER BY q.priority_level DESC, q.arrival_sequence ASC`
  );
}

export async function priorityLevels() {
  return query('SELECT level, name, color, target_wait_minutes FROM priority_levels ORDER BY level DESC');
}

export async function todayEntriesForDepartment(departmentId) {
  return query(
    `${ENTRY_SELECT} WHERE q.department_id = ? AND q.token_date = CURDATE() ORDER BY q.id DESC`,
    [departmentId]
  );
}
