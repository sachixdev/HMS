// Repository: analytics aggregates. Every number comes from SQL over the real
// database; nothing is estimated or fabricated.
//
// Waiting time definition (used everywhere in MediQueue):
//   waiting time = called_time - check_in_time
// i.e. the time from queue check-in to the "called" service milestone.
// Consultation duration (reported separately) = completion_time - consultation_start_time.
import { query } from '../config/database.js';
import { toNumber, toNullableNumber } from './helpers.js';

const RANGE = '>= ? AND q.check_in_time < DATE_ADD(?, INTERVAL 1 DAY)';

export async function overview() {
  const rows = await query(
    `SELECT
       (SELECT COUNT(*) FROM patients) AS totalPatients,
       (SELECT COUNT(*) FROM visits WHERE status = 'OPEN') AS activeVisits,
       (SELECT COUNT(*) FROM queue_entries WHERE status = 'WAITING') AS waitingNow,
       (SELECT COUNT(*) FROM queue_entries WHERE status = 'CALLED') AS calledNow,
       (SELECT COUNT(*) FROM queue_entries WHERE status = 'IN_CONSULTATION') AS inConsultationNow,
       (SELECT COUNT(*) FROM queue_entries
         WHERE status = 'COMPLETED' AND completion_time >= CURDATE() AND completion_time < DATE_ADD(CURDATE(), INTERVAL 1 DAY)) AS completedToday,
       (SELECT COUNT(*) FROM appointments
         WHERE appointment_date = CURDATE() AND status IN ('PENDING','BOOKED','CHECKED_IN')) AS appointmentsToday,
       (SELECT COUNT(*) FROM appointments
         WHERE status IN ('PENDING','BOOKED','CHECKED_IN') AND appointment_date >= CURDATE()) AS activeAppointments,
       (SELECT COUNT(*) FROM appointments WHERE status = 'PENDING') AS pendingAppointments,
       (SELECT COUNT(*) FROM queue_entries
         WHERE priority_level >= 4 AND status IN ('WAITING','CALLED','IN_CONSULTATION')) AS emergencyActive,
       (SELECT COUNT(*) FROM queue_entries
         WHERE priority_level = 5 AND status = 'WAITING') AS criticalWaiting,
       (SELECT COUNT(*) FROM doctors d
         WHERE d.is_available = 1 AND d.is_active = 1) AS availableDoctors,
       (SELECT COUNT(*) FROM departments WHERE is_active = 1) AS activeDepartments,
       (SELECT ROUND(AVG(TIMESTAMPDIFF(SECOND, check_in_time, called_time)) / 60, 2)
          FROM queue_entries
         WHERE check_in_time >= CURDATE() AND check_in_time < DATE_ADD(CURDATE(), INTERVAL 1 DAY)
           AND called_time IS NOT NULL) AS avgWaitMinutesToday,
       (SELECT ROUND(AVG(TIMESTAMPDIFF(SECOND, consultation_start_time, completion_time)) / 60, 2)
          FROM queue_entries
         WHERE completion_time >= CURDATE() AND completion_time < DATE_ADD(CURDATE(), INTERVAL 1 DAY)
           AND consultation_start_time IS NOT NULL AND completion_time IS NOT NULL) AS avgConsultMinutesToday`
  );
  const r = rows[0];
  return {
    totalPatients: toNumber(r.totalPatients),
    activeVisits: toNumber(r.activeVisits),
    waitingNow: toNumber(r.waitingNow),
    calledNow: toNumber(r.calledNow),
    inConsultationNow: toNumber(r.inConsultationNow),
    completedToday: toNumber(r.completedToday),
    appointmentsToday: toNumber(r.appointmentsToday),
    activeAppointments: toNumber(r.activeAppointments),
    pendingAppointments: toNumber(r.pendingAppointments),
    emergencyActive: toNumber(r.emergencyActive),
    criticalWaiting: toNumber(r.criticalWaiting),
    availableDoctors: toNumber(r.availableDoctors),
    activeDepartments: toNumber(r.activeDepartments),
    avgWaitMinutesToday: toNullableNumber(r.avgWaitMinutesToday),
    avgConsultMinutesToday: toNullableNumber(r.avgConsultMinutesToday),
  };
}

export async function priorityDistribution(dateFrom, dateTo) {
  const rows = await query(
    `SELECT pl.level, pl.name, pl.color,
            COUNT(q.id) AS entries,
            COALESCE(SUM(q.status = 'WAITING'), 0) AS waiting,
            COALESCE(SUM(q.status = 'COMPLETED'), 0) AS completed
       FROM priority_levels pl
       LEFT JOIN queue_entries q
         ON q.priority_level = pl.level AND q.check_in_time ${RANGE}
      GROUP BY pl.level, pl.name, pl.color
      ORDER BY pl.level DESC`,
    [dateFrom, dateTo]
  );
  return rows.map((r) => ({
    level: Number(r.level),
    name: r.name,
    color: r.color,
    entries: toNumber(r.entries),
    waiting: toNumber(r.waiting),
    completed: toNumber(r.completed),
  }));
}

export async function departmentWorkload(dateFrom, dateTo) {
  const rows = await query(
    `SELECT d.id, d.code, d.name, d.is_active,
            COALESCE(SUM(q.status = 'WAITING'), 0) AS waiting,
            COALESCE(SUM(q.status = 'CALLED'), 0) AS called,
            COALESCE(SUM(q.status = 'IN_CONSULTATION'), 0) AS inConsultation,
            COALESCE(SUM(q.status = 'COMPLETED' AND q.completion_time >= CURDATE()
                         AND q.completion_time < DATE_ADD(CURDATE(), INTERVAL 1 DAY)), 0) AS completedToday,
            COUNT(q.id) AS totalToday,
            ROUND(AVG(CASE WHEN q.called_time IS NOT NULL
                           THEN TIMESTAMPDIFF(SECOND, q.check_in_time, q.called_time) / 60 END), 2) AS avgWaitMinutes
       FROM departments d
       LEFT JOIN queue_entries q
         ON q.department_id = d.id AND q.check_in_time ${RANGE}
      GROUP BY d.id, d.code, d.name, d.is_active
      ORDER BY d.name ASC`,
    [dateFrom, dateTo]
  );
  return rows.map((r) => ({
    departmentId: Number(r.id),
    code: r.code,
    name: r.name,
    isActive: Boolean(r.is_active),
    waiting: toNumber(r.waiting),
    called: toNumber(r.called),
    inConsultation: toNumber(r.inConsultation),
    completedToday: toNumber(r.completedToday),
    totalToday: toNumber(r.totalToday),
    avgWaitMinutes: toNullableNumber(r.avgWaitMinutes),
  }));
}

export async function appointmentTrends(days) {
  const safeDays = Math.min(90, Math.max(1, Number(days) || 14));
  const rows = await query(
    `SELECT appointment_date AS date,
            COUNT(*) AS total,
            COALESCE(SUM(status = 'BOOKED'), 0) AS booked,
            COALESCE(SUM(status = 'CHECKED_IN'), 0) AS checkedIn,
            COALESCE(SUM(status = 'COMPLETED'), 0) AS completed,
            COALESCE(SUM(status = 'CANCELLED'), 0) AS cancelled,
            COALESCE(SUM(status = 'NO_SHOW'), 0) AS noShow
       FROM appointments
      WHERE appointment_date BETWEEN DATE_SUB(CURDATE(), INTERVAL ${safeDays - 1} DAY) AND CURDATE()
      GROUP BY appointment_date
      ORDER BY appointment_date ASC`
  );
  return rows.map((r) => ({
    date: r.date,
    total: toNumber(r.total),
    booked: toNumber(r.booked),
    checkedIn: toNumber(r.checkedIn),
    completed: toNumber(r.completed),
    cancelled: toNumber(r.cancelled),
    noShow: toNumber(r.noShow),
  }));
}

export async function doctorWorkload() {
  const rows = await query(
    `SELECT doc.id, doc.full_name, dep.code AS department_code, dep.name AS department_name, doc.is_available, doc.is_active,
            (SELECT COUNT(*) FROM queue_entries q
              WHERE q.assigned_doctor_id = doc.id AND q.status = 'COMPLETED'
                AND q.completion_time >= CURDATE() AND q.completion_time < DATE_ADD(CURDATE(), INTERVAL 1 DAY)) AS completedToday,
            (SELECT COUNT(*) FROM queue_entries q
              WHERE q.assigned_doctor_id = doc.id AND q.status IN ('CALLED','IN_CONSULTATION')) AS activeNow,
            (SELECT COUNT(*) FROM appointments a
              WHERE a.doctor_id = doc.id AND a.appointment_date = CURDATE() AND a.status IN ('PENDING','BOOKED','CHECKED_IN')) AS appointmentsToday
       FROM doctors doc
       JOIN departments dep ON dep.id = doc.department_id
      WHERE doc.is_active = 1
      ORDER BY completedToday DESC, activeNow DESC, doc.full_name ASC`
  );
  return rows.map((r) => ({
    doctorId: Number(r.id),
    doctorName: r.full_name,
    departmentCode: r.department_code,
    departmentName: r.department_name,
    isAvailable: Boolean(r.is_available),
    completedToday: toNumber(r.completedToday),
    activeNow: toNumber(r.activeNow),
    appointmentsToday: toNumber(r.appointmentsToday),
  }));
}

export async function recentActivity(limit = 10) {
  return query(
    `SELECT a.id, a.action, a.entity_type, a.entity_id, a.description, a.created_at,
            u.full_name AS user_name
       FROM audit_logs a
       LEFT JOIN users u ON u.id = a.user_id
      ORDER BY a.created_at DESC, a.id DESC
      LIMIT ${Number(limit)}`
  );
}
