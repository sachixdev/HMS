// Repository: row sources for CSV reports (SQL only, parameterised).
import { query } from '../config/database.js';

export async function patientsRows() {
  return query(
    `SELECT patient_code, full_name, date_of_birth, gender, phone, email, blood_group, created_at
       FROM patients ORDER BY patient_code ASC`
  );
}

export async function appointmentsRows(dateFrom, dateTo) {
  return query(
    `SELECT a.appointment_code, a.appointment_date, a.appointment_time, a.duration_minutes, a.status,
            p.patient_code, p.full_name AS patient_name, du.full_name AS doctor_name,
            dep.code AS department_code, a.reason
       FROM appointments a
       JOIN patients p ON p.id = a.patient_id
       JOIN doctors doc ON doc.id = a.doctor_id
       JOIN users du ON du.id = doc.user_id
       JOIN departments dep ON dep.id = doc.department_id
      WHERE a.appointment_date >= ? AND a.appointment_date <= ?
      ORDER BY a.appointment_date ASC, a.appointment_time ASC, a.id ASC`,
    [dateFrom, dateTo]
  );
}

export async function queueHistoryRows(dateFrom, dateTo) {
  return query(
    `SELECT q.token_id, q.token_date, q.token_number, d.code AS department_code, d.name AS department_name,
            p.patient_code, p.full_name AS patient_name, q.priority_level, pl.name AS priority_name,
            q.status, q.check_in_time, q.called_time, q.consultation_start_time, q.completion_time,
            ROUND(TIMESTAMPDIFF(SECOND, q.check_in_time, q.called_time) / 60, 2) AS wait_minutes,
            du.full_name AS doctor_name
       FROM queue_entries q
       JOIN visits v ON v.id = q.visit_id
       JOIN patients p ON p.id = v.patient_id
       JOIN departments d ON d.id = q.department_id
       JOIN priority_levels pl ON pl.level = q.priority_level
       LEFT JOIN doctors doc ON doc.id = q.assigned_doctor_id
       LEFT JOIN users du ON du.id = doc.user_id
      WHERE q.token_date >= ? AND q.token_date <= ?
      ORDER BY q.token_date ASC, q.department_id ASC, q.token_number ASC`,
    [dateFrom, dateTo]
  );
}

export async function departmentSummaryRows(dateFrom, dateTo) {
  return query(
    `SELECT d.code, d.name,
            COUNT(q.id) AS total_entries,
            COALESCE(SUM(q.status = 'COMPLETED'), 0) AS completed,
            COALESCE(SUM(q.status IN ('WAITING','CALLED','IN_CONSULTATION')), 0) AS still_active,
            ROUND(AVG(CASE WHEN q.called_time IS NOT NULL
                           THEN TIMESTAMPDIFF(SECOND, q.check_in_time, q.called_time) / 60 END), 2) AS avg_wait_minutes
       FROM departments d
       LEFT JOIN queue_entries q ON q.department_id = d.id AND q.check_in_time >= ? AND q.check_in_time < DATE_ADD(?, INTERVAL 1 DAY)
      GROUP BY d.id, d.code, d.name
      ORDER BY d.name ASC`,
    [dateFrom, dateTo]
  );
}
