// Service: doctors (independent DB entities — NO login accounts), schedules & slots.
import { withTransaction } from '../config/database.js';
import { ApiError } from '../utils/ApiError.js';
import { getPagination } from '../utils/pagination.js';
import { paginationMeta } from '../utils/response.js';
import { mapDoctor, mapSchedule } from '../utils/mappers.js';
import * as doctorRepo from '../repositories/doctor.repo.js';
import * as departmentRepo from '../repositories/department.repo.js';
import * as auditService from './audit.service.js';

const hhmm = (t) => (typeof t === 'string' ? t.slice(0, 5) : t);
const toMinutes = (t) => {
  const [h, m] = String(t).slice(0, 5).split(':').map(Number);
  return h * 60 + m;
};
const fmtTime = (minutes) => `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;

export function isoDayOfWeek(dateStr) {
  const day = new Date(`${dateStr}T00:00:00Z`).getUTCDay();
  return day === 0 ? 7 : day;
}

export async function listDoctors(query, { activeOnly = false } = {}) {
  const { page, limit } = getPagination(query);
  let available;
  if (query.available === 'true' || query.available === '1') available = true;
  else if (query.available === 'false' || query.available === '0') available = false;
  const { rows, total } = await doctorRepo.list({
    departmentId: query.departmentId ? Number(query.departmentId) : undefined,
    available,
    activeOnly,
    search: query.search?.trim() || undefined,
    page,
    limit,
  });
  return { items: rows.map(mapDoctor), meta: paginationMeta({ page, limit, total }) };
}

export async function listPublicDoctors(query = {}) {
  const rows = await doctorRepo.listPublicAvailable({
    departmentId: query.departmentId ? Number(query.departmentId) : null,
    search: query.search?.trim() || null,
  });
  const items = [];
  for (const row of rows) {
    const schedules = await doctorRepo.schedules(row.id);
    items.push({
      id: Number(row.id),
      fullName: row.full_name,
      departmentId: Number(row.department_id),
      departmentCode: row.department_code,
      departmentName: row.department_name,
      specialization: row.specialization,
      roomNumber: row.room_number ?? null,
      isAvailable: Boolean(row.is_available),
      schedules: schedules.filter((s) => s.is_active).map(mapSchedule),
    });
  }
  return items;
}

export async function getDoctor(id) {
  const row = await doctorRepo.findById(id);
  if (!row) throw new ApiError(404, 'NOT_FOUND', 'Doctor was not found.');
  const schedules = await doctorRepo.schedules(id);
  return { ...mapDoctor(row), schedules: schedules.map(mapSchedule) };
}

export async function registerDoctor(input, actor, meta = {}) {
  const fullName = input.fullName.trim().replace(/\s+/g, ' ');
  const email = input.email ? input.email.trim().toLowerCase() : null;
  const phone = input.phone ? input.phone.trim() : null;

  const doctorId = await withTransaction(async (conn) => {
    const department = await departmentRepo.findByIdForUpdate(conn, input.departmentId);
    if (!department) throw new ApiError(404, 'NOT_FOUND', 'Department was not found.');
    if (!department.is_active) throw new ApiError(409, 'DEPARTMENT_INACTIVE', 'Doctors can only be assigned to an active department.');
    if (await doctorRepo.licenseExists(input.licenseNumber.trim())) {
      throw new ApiError(409, 'DUPLICATE_RECORD', 'A doctor with this license number already exists.');
    }

    const newDoctorId = await doctorRepo.create(conn, {
      fullName,
      email,
      phone,
      departmentId: input.departmentId,
      specialization: input.specialization.trim(),
      licenseNumber: input.licenseNumber.trim(),
      roomNumber: input.roomNumber ? input.roomNumber.trim() : null,
      isAvailable: input.isAvailable !== false,
      isActive: true,
    });
    await auditService.record(conn, {
      userId: actor.id,
      action: 'DOCTOR_CREATED',
      entityType: 'DOCTOR',
      entityId: String(newDoctorId),
      description: `Added doctor entity ${fullName} in ${department.code}`,
      metadata: { doctorId: newDoctorId, departmentId: input.departmentId },
      ipAddress: meta.ip,
    });
    return newDoctorId;
  });

  return getDoctor(doctorId);
}

export async function updateDoctor(id, input, actor, meta = {}) {
  const fields = {};
  if (input.fullName !== undefined) fields.fullName = input.fullName.trim().replace(/\s+/g, ' ');
  if (input.email !== undefined) fields.email = input.email ? input.email.trim().toLowerCase() : null;
  if (input.phone !== undefined) fields.phone = input.phone ? input.phone.trim() : null;
  if (input.departmentId !== undefined) fields.departmentId = input.departmentId;
  if (input.specialization !== undefined) fields.specialization = input.specialization.trim();
  if (input.licenseNumber !== undefined) fields.licenseNumber = input.licenseNumber.trim();
  if (input.roomNumber !== undefined) fields.roomNumber = input.roomNumber ? input.roomNumber.trim() : null;
  if (input.isAvailable !== undefined) fields.isAvailable = input.isAvailable ? 1 : 0;
  if (input.isActive !== undefined) {
    fields.isActive = input.isActive ? 1 : 0;
    if (!input.isActive) fields.isAvailable = 0;
  }
  if (Object.keys(fields).length === 0) throw ApiError.badRequest('No updatable fields were supplied.');

  await withTransaction(async (conn) => {
    const current = await doctorRepo.lockById(conn, id);
    if (!current) throw new ApiError(404, 'NOT_FOUND', 'Doctor was not found.');
    if (fields.departmentId !== undefined && fields.departmentId !== Number(current.department_id)) {
      const department = await departmentRepo.findByIdForUpdate(conn, fields.departmentId);
      if (!department) throw new ApiError(404, 'NOT_FOUND', 'Department was not found.');
      if (!department.is_active) throw new ApiError(409, 'DEPARTMENT_INACTIVE', 'Doctors can only be assigned to an active department.');
    }
    if (fields.licenseNumber !== undefined && fields.licenseNumber !== current.license_number) {
      if (await doctorRepo.licenseExists(fields.licenseNumber, id)) {
        throw new ApiError(409, 'DUPLICATE_RECORD', 'A doctor with this license number already exists.');
      }
    }
    await doctorRepo.update(conn, id, fields);
    await auditService.record(conn, {
      userId: actor.id,
      action: fields.isActive === 0 ? 'DOCTOR_DEACTIVATED' : 'DOCTOR_UPDATED',
      entityType: 'DOCTOR',
      entityId: String(id),
      description: `Updated doctor profile ${id}`,
      metadata: { fields: Object.keys(fields), isAvailable: fields.isAvailable, isActive: fields.isActive },
      ipAddress: meta.ip,
    });
  });

  return getDoctor(id);
}

export async function getSchedules(doctorId) {
  const doctor = await doctorRepo.findById(doctorId);
  if (!doctor) throw new ApiError(404, 'NOT_FOUND', 'Doctor was not found.');
  const rows = await doctorRepo.schedules(doctorId);
  return { doctorId, schedules: rows.map(mapSchedule) };
}

export async function replaceSchedules(doctorId, windows, actor, meta = {}) {
  if (!Array.isArray(windows)) throw ApiError.badRequest('schedules must be an array.');
  if (windows.length > 21) throw ApiError.badRequest('A doctor can have at most 21 schedule windows.');

  const normalized = windows.map((w, index) => {
    const dayOfWeek = Number(w.dayOfWeek);
    const start = String(w.startTime).slice(0, 5);
    const end = String(w.endTime).slice(0, 5);
    const slotMinutes = w.slotMinutes === undefined ? 15 : Number(w.slotMinutes);
    if (!Number.isInteger(dayOfWeek) || dayOfWeek < 1 || dayOfWeek > 7) throw ApiError.badRequest(`schedules[${index}].dayOfWeek must be 1..7.`);
    if (toMinutes(end) <= toMinutes(start)) throw ApiError.badRequest(`schedules[${index}].endTime must be after startTime.`);
    if (!Number.isInteger(slotMinutes) || slotMinutes < 5 || slotMinutes > 240) throw ApiError.badRequest(`schedules[${index}].slotMinutes must be between 5 and 240.`);
    return { dayOfWeek, startTime: `${start}:00`, endTime: `${end}:00`, slotMinutes, isActive: w.isActive !== false };
  });

  const byDay = new Map();
  for (const w of normalized) {
    if (!w.isActive) continue;
    if (!byDay.has(w.dayOfWeek)) byDay.set(w.dayOfWeek, []);
    byDay.get(w.dayOfWeek).push(w);
  }
  for (const [day, list] of byDay.entries()) {
    list.sort((a, b) => toMinutes(a.startTime) - toMinutes(b.startTime));
    for (let i = 1; i < list.length; i += 1) {
      if (toMinutes(list[i].startTime) < toMinutes(list[i - 1].endTime)) {
        throw ApiError.badRequest(`Active schedule windows overlap on day ${day}.`);
      }
    }
  }

  await withTransaction(async (conn) => {
    const doctor = await doctorRepo.lockById(conn, doctorId);
    if (!doctor) throw new ApiError(404, 'NOT_FOUND', 'Doctor was not found.');
    await doctorRepo.replaceSchedules(conn, doctorId, normalized);
    await auditService.record(conn, {
      userId: actor.id,
      action: 'DOCTOR_SCHEDULES_UPDATED',
      entityType: 'DOCTOR',
      entityId: String(doctorId),
      description: `Replaced weekly schedule for doctor ${doctorId}`,
      metadata: { windows: normalized.length },
      ipAddress: meta.ip,
    });
  });

  return getSchedules(doctorId);
}

export async function getSlots(doctorId, date) {
  const doctor = await doctorRepo.findById(doctorId);
  if (!doctor || !doctor.is_active) throw new ApiError(404, 'NOT_FOUND', 'Doctor was not found.');
  const nowInfo = await doctorRepo.nowInfo();
  const today = nowInfo.today;
  if (date < today) return { doctorId, date, slots: [] };

  const dow = isoDayOfWeek(date);
  const windows = await doctorRepo.activeWindowsForDay(null, doctorId, dow);
  const appointments = await doctorRepo.appointmentsOnDate(null, doctorId, date);
  const nowMinutes = toMinutes(String(nowInfo.now).slice(11, 16));

  const busy = appointments.map((a) => {
    const start = toMinutes(a.appointment_time);
    return { start, end: start + Number(a.duration_minutes) };
  });

  const slots = [];
  for (const w of windows) {
    const ws = toMinutes(w.start_time);
    const we = toMinutes(w.end_time);
    const step = Number(w.slot_minutes);
    for (let start = ws; start + step <= we; start += step) {
      const end = start + step;
      if (date === today && start <= nowMinutes) continue;
      if (busy.some((b) => start < b.end && end > b.start)) continue;
      slots.push({ time: fmtTime(start), endTime: fmtTime(end), slotMinutes: step });
    }
  }
  slots.sort((a, b) => a.time.localeCompare(b.time));
  return { doctorId, date, slots };
}

export { hhmm };
