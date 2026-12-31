// Service: analytics and statistics derived from the real MySQL database.
// Waiting time is defined once and used everywhere:
//   waiting time = called_time - check_in_time (check-in to the "called" milestone).
import { ApiError } from '../utils/ApiError.js';
import * as analyticsRepo from '../repositories/analytics.repo.js';
import * as doctorRepo from '../repositories/doctor.repo.js';

export const WAITING_TIME_DEFINITION = 'Waiting time = called_time - check_in_time (queue check-in to the called service milestone).';

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function isValidDate(value) {
  if (!DATE_RE.test(value)) return false;
  const d = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

/** Resolve a date range from query values; defaults to today (database date). */
export async function resolveRange({ dateFrom, dateTo } = {}) {
  const { today } = await doctorRepo.nowInfo();
  const from = dateFrom || today;
  const to = dateTo || today;
  if (!isValidDate(from) || !isValidDate(to)) throw ApiError.badRequest('dateFrom and dateTo must be valid dates in YYYY-MM-DD format.');
  if (from > to) throw ApiError.badRequest('dateFrom must be on or before dateTo.');
  const days = Math.round((new Date(`${to}T00:00:00Z`) - new Date(`${from}T00:00:00Z`)) / 86400000) + 1;
  if (days > 366) throw ApiError.badRequest('The date range must not exceed 366 days.');
  return { dateFrom: from, dateTo: to, today };
}

export async function getOverview() {
  const [data, recentActivity] = await Promise.all([
    analyticsRepo.overview(),
    analyticsRepo.recentActivity(12),
  ]);
  return {
    ...data,
    recentActivity: recentActivity.map((r) => ({
      id: Number(r.id),
      action: r.action,
      entityType: r.entity_type,
      entityId: r.entity_id,
      description: r.description,
      userName: r.user_name ?? 'System',
      createdAt: r.created_at,
    })),
    waitingTimeDefinition: WAITING_TIME_DEFINITION,
    generatedAt: new Date().toISOString(),
  };
}

export async function getPriorityDistribution(query) {
  const { dateFrom, dateTo } = await resolveRange(query);
  const levels = await analyticsRepo.priorityDistribution(dateFrom, dateTo);
  return {
    dateFrom,
    dateTo,
    levels,
    totalEntries: levels.reduce((sum, l) => sum + l.entries, 0),
  };
}

export async function getDepartmentWorkload(query) {
  const { dateFrom, dateTo } = await resolveRange(query);
  const departments = await analyticsRepo.departmentWorkload(dateFrom, dateTo);
  const totals = departments.reduce(
    (acc, d) => ({
      waiting: acc.waiting + d.waiting,
      called: acc.called + d.called,
      inConsultation: acc.inConsultation + d.inConsultation,
      completedToday: acc.completedToday + d.completedToday,
      totalToday: acc.totalToday + d.totalToday,
    }),
    { waiting: 0, called: 0, inConsultation: 0, completedToday: 0, totalToday: 0 }
  );
  return { dateFrom, dateTo, departments, totals, waitingTimeDefinition: WAITING_TIME_DEFINITION };
}

function addDays(dateStr, delta) {
  const d = new Date(`${dateStr}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + delta);
  return d.toISOString().slice(0, 10);
}

export async function getAppointmentTrends(query) {
  const days = Math.min(90, Math.max(1, Number.parseInt(query.days ?? '14', 10) || 14));
  const { today } = await doctorRepo.nowInfo();
  const rows = await analyticsRepo.appointmentTrends(days);
  const byDate = new Map(rows.map((r) => [r.date, r]));
  const series = [];
  for (let i = days - 1; i >= 0; i -= 1) {
    const date = addDays(today, -i);
    series.push(byDate.get(date) ?? { date, total: 0, booked: 0, checkedIn: 0, completed: 0, cancelled: 0, noShow: 0 });
  }
  const totals = series.reduce(
    (acc, r) => ({
      total: acc.total + r.total,
      booked: acc.booked + r.booked,
      checkedIn: acc.checkedIn + r.checkedIn,
      completed: acc.completed + r.completed,
      cancelled: acc.cancelled + r.cancelled,
      noShow: acc.noShow + r.noShow,
    }),
    { total: 0, booked: 0, checkedIn: 0, completed: 0, cancelled: 0, noShow: 0 }
  );
  return { days, dateFrom: series[0]?.date ?? today, dateTo: today, series, totals };
}

export async function getDoctorWorkload() {
  const { today } = await doctorRepo.nowInfo();
  const doctors = await analyticsRepo.doctorWorkload();
  return { date: today, doctors };
}
