// Service: CSV reports. Every row comes from MySQL; role checks are enforced here
// (and the route requires authentication).
import { ApiError } from '../utils/ApiError.js';
import { toCsv, csvAttachmentName } from '../utils/csv.js';
import * as reportRepo from '../repositories/report.repo.js';
import * as doctorRepo from '../repositories/doctor.repo.js';
import * as auditService from './audit.service.js';

const REPORTS = {
  patients: {
    roles: ['ADMIN', 'RECEPTIONIST'],
    columns: ['patient_code', 'full_name', 'date_of_birth', 'gender', 'phone', 'email', 'blood_group', 'registered_at'],
    async rows() {
      const rows = await reportRepo.patientsRows();
      return rows.map((r) => [r.patient_code, r.full_name, r.date_of_birth, r.gender, r.phone, r.email, r.blood_group, r.created_at]);
    },
  },
  appointments: {
    roles: ['ADMIN', 'RECEPTIONIST'],
    columns: ['appointment_code', 'date', 'time', 'duration_minutes', 'status', 'patient_code', 'patient_name', 'doctor_name', 'department_code', 'reason'],
    async rows(range) {
      const rows = await reportRepo.appointmentsRows(range.dateFrom, range.dateTo);
      return rows.map((r) => [
        r.appointment_code, r.appointment_date, r.appointment_time, r.duration_minutes, r.status,
        r.patient_code, r.patient_name, r.doctor_name, r.department_code, r.reason,
      ]);
    },
  },
  'queue-history': {
    roles: ['ADMIN', 'DOCTOR', 'RECEPTIONIST'],
    columns: ['token_id', 'token_date', 'token_number', 'department_code', 'department_name', 'patient_code', 'patient_name', 'priority_level', 'priority_name', 'status', 'check_in_time', 'called_time', 'consultation_start_time', 'completion_time', 'wait_minutes', 'doctor_name'],
    async rows(range) {
      const rows = await reportRepo.queueHistoryRows(range.dateFrom, range.dateTo);
      return rows.map((r) => [
        r.token_id, r.token_date, r.token_number, r.department_code, r.department_name,
        r.patient_code, r.patient_name, r.priority_level, r.priority_name, r.status,
        r.check_in_time, r.called_time, r.consultation_start_time, r.completion_time, r.wait_minutes, r.doctor_name,
      ]);
    },
  },
  'analytics-summary': {
    roles: ['ADMIN', 'DOCTOR'],
    columns: ['department_code', 'department_name', 'total_entries', 'completed', 'still_active', 'avg_wait_minutes'],
    async rows(range) {
      const rows = await reportRepo.departmentSummaryRows(range.dateFrom, range.dateTo);
      return rows.map((r) => [r.code, r.name, r.total_entries, r.completed, r.still_active, r.avg_wait_minutes]);
    },
  },
};

export function listReportTypes() {
  return Object.keys(REPORTS);
}

/** Build an authorised CSV report. Returns { filename, contentType, csv, rowCount }. */
export async function buildReport(type, query, actor, meta = {}) {
  const report = REPORTS[type];
  if (!report) throw new ApiError(404, 'NOT_FOUND', `Unknown report type "${String(type).slice(0, 40)}".`);
  if (!report.roles.includes(actor.role)) throw new ApiError(403, 'FORBIDDEN', 'You do not have permission to export this report.');

  const { today } = await doctorRepo.nowInfo();
  const dateRe = /^\d{4}-\d{2}-\d{2}$/;
  const dateFrom = query.dateFrom || today;
  const dateTo = query.dateTo || today;
  if (!dateRe.test(dateFrom) || !dateRe.test(dateTo)) throw ApiError.badRequest('dateFrom and dateTo must use YYYY-MM-DD.');
  if (dateFrom > dateTo) throw ApiError.badRequest('dateFrom must be on or before dateTo.');

  const rows = await report.rows({ dateFrom, dateTo });
  const csv = toCsv({ columns: report.columns, rows });
  const filename = csvAttachmentName(type);

  try {
    await auditService.log({
      userId: actor.id,
      action: 'REPORT_EXPORTED',
      entityType: 'REPORT',
      entityId: type,
      description: `Exported ${type} CSV report (${rows.length} rows)`,
      metadata: { type, dateFrom, dateTo, rowCount: rows.length },
      ipAddress: meta.ip,
    });
  } catch {
    // Export still succeeds even if the audit write fails.
  }

  return { filename, contentType: 'text/csv; charset=utf-8', csv, rowCount: rows.length, dateFrom, dateTo };
}
