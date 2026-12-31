// Service: appointments - booking, rescheduling, cancellation, check-in, no-show.
// Doctor schedules, overlaps and status transitions are validated inside locked
// transactions. Appointment check-in creates a linked visit and a real queue entry
// (through the queue service and the C++ engine).
import { withTransaction } from '../config/database.js';
import { ApiError } from '../utils/ApiError.js';
import { getPagination } from '../utils/pagination.js';
import { paginationMeta } from '../utils/response.js';
import { mapAppointment, mapVisit } from '../utils/mappers.js';
import * as appointmentRepo from '../repositories/appointment.repo.js';
import * as doctorRepo from '../repositories/doctor.repo.js';
import * as departmentRepo from '../repositories/department.repo.js';
import * as patientRepo from '../repositories/patient.repo.js';
import * as visitRepo from '../repositories/visit.repo.js';
import * as sequenceRepo from '../repositories/sequence.repo.js';
import * as auditService from './audit.service.js';
import * as realtime from './realtime.service.js';
import * as queueService from './queue.service.js';
import { isoDayOfWeek } from './doctor.service.js';
import { allocateVisitCode } from './visit.service.js';

const toMinutes = (t) => {
  const [h, m] = String(t).slice(0, 5).split(':').map(Number);
  return h * 60 + m;
};

/**
 * Validate that date/time fits an active schedule window of the doctor, starts on
 * a slot boundary, does not exceed the window, is in the future, and does not
 * overlap an existing active appointment. Must run inside a transaction that holds
 * the doctor row lock.
 */
async function validateBookableSlot(conn, doctorId, input, excludeId = 0) {
  const { date, time } = input;
  const { today, now } = await sequenceRepo.currentDate(conn);
  if (date < today) throw ApiError.badRequest('Appointment date cannot be in the past.');
  if (date === today && time <= String(now).slice(11, 16)) {
    throw ApiError.badRequest('Appointment time must be in the future.');
  }
  const dow = isoDayOfWeek(date);
  const windows = await doctorRepo.activeWindowsForDay(conn, doctorId, dow);
  if (windows.length === 0) throw ApiError.badRequest('The doctor has no active schedule on this day.');

  const startMin = toMinutes(time);
  let durationMinutes = null;
  for (const w of windows) {
    const ws = toMinutes(w.start_time);
    const we = toMinutes(w.end_time);
    const slot = Number(w.slot_minutes);
    if (startMin < ws || startMin >= we) continue;
    const dur = input.durationMinutes ?? slot;
    if (!Number.isInteger(dur) || dur < 5 || dur > 120) throw ApiError.badRequest('durationMinutes must be an integer between 5 and 120.');
    if ((startMin - ws) % slot !== 0) throw ApiError.badRequest('Appointment time must align with the doctor\'s slot start times.');
    if (startMin + dur > we) throw ApiError.badRequest('Appointment does not fit inside the doctor\'s schedule window.');
    durationMinutes = dur;
    break;
  }
  if (durationMinutes === null) throw ApiError.badRequest('Appointment time is outside the doctor\'s schedule.');

  const overlap = await appointmentRepo.findOverlap(conn, {
    doctorId,
    date,
    startTime: `${time}:00`,
    durationMinutes,
    excludeId,
  });
  if (overlap) {
    throw new ApiError(409, 'APPOINTMENT_OVERLAP', `The doctor already has an active appointment at ${String(overlap.appointment_time).slice(0, 5)}.`, {
      conflictAppointmentId: Number(overlap.id),
      conflictTime: String(overlap.appointment_time).slice(0, 5),
    });
  }
  return { durationMinutes, appointmentTime: `${time}:00` };
}

export async function listAppointments(query) {
  const { page, limit } = getPagination(query);
  const { rows, total } = await appointmentRepo.list({
    date: query.date || undefined,
    doctorId: query.doctorId ? Number(query.doctorId) : undefined,
    patientId: query.patientId ? Number(query.patientId) : undefined,
    status: query.status || undefined,
    search: query.search?.trim() || undefined,
    page,
    limit,
  });
  return { items: rows.map(mapAppointment), meta: paginationMeta({ page, limit, total }) };
}

export async function getAppointment(id) {
  const row = await appointmentRepo.findById(id);
  if (!row) throw new ApiError(404, 'NOT_FOUND', 'Appointment was not found.');
  return mapAppointment(row);
}

export async function bookAppointment(input, actor, meta = {}) {
  const appointmentId = await withTransaction(async (conn) => {
    const doctor = await doctorRepo.lockById(conn, input.doctorId);
    if (!doctor) throw new ApiError(404, 'NOT_FOUND', 'Doctor was not found.');
    const doctorView = await doctorRepo.findById(input.doctorId);
    if (!doctorView || !doctorView.is_active) throw new ApiError(409, 'CONFLICT', 'Doctor profile is inactive.');
    const department = await departmentRepo.findById(doctor.department_id);
    if (!department || !department.is_active) throw new ApiError(409, 'DEPARTMENT_INACTIVE', 'The doctor\'s department is inactive.');
    if (!Number(doctor.is_available)) throw new ApiError(409, 'CONFLICT', 'The doctor is not available for appointments.');
    const patient = await patientRepo.lockById(conn, input.patientId);
    if (!patient) throw new ApiError(404, 'NOT_FOUND', 'Patient was not found.');

    const initialStatus = actor.role === 'PATIENT' ? 'PENDING' : 'BOOKED';
    const { durationMinutes, appointmentTime } = await validateBookableSlot(conn, input.doctorId, input, 0);
    const seq = await sequenceRepo.nextAppointmentCode(conn);
    const appointmentCode = `APT-${String(seq).padStart(6, '0')}`;
    const id = await appointmentRepo.create(conn, {
      appointmentCode,
      patientId: input.patientId,
      doctorId: input.doctorId,
      appointmentDate: input.date,
      appointmentTime,
      durationMinutes,
      reason: input.reason ? input.reason.trim() : null,
      status: initialStatus,
      bookedBy: actor.id,
    });
    await auditService.record(conn, {
      userId: actor.id,
      action: initialStatus === 'PENDING' ? 'APPOINTMENT_REQUESTED' : 'APPOINTMENT_BOOKED',
      entityType: 'APPOINTMENT',
      entityId: appointmentCode,
      description: `${initialStatus === 'PENDING' ? 'Requested' : 'Booked'} appointment ${appointmentCode}`,
      metadata: { appointmentId: id, doctorId: input.doctorId, patientId: input.patientId, date: input.date, time: input.time, status: initialStatus },
      ipAddress: meta.ip,
    });
    return { id, departmentId: Number(doctor.department_id), appointmentCode, patientId: input.patientId, status: initialStatus };
  });

  realtime.publishAppointmentUpdated(
    appointmentId.departmentId,
    { appointmentId: appointmentId.id, status: appointmentId.status, date: input.date, time: input.time },
    appointmentId.patientId
  );
  return getAppointment(appointmentId.id);
}

export async function approveAppointment(id, actor, meta = {}) {
  const result = await withTransaction(async (conn) => {
    const current = await appointmentRepo.lockById(conn, id);
    if (!current) throw new ApiError(404, 'NOT_FOUND', 'Appointment was not found.');
    if (current.status !== 'PENDING') {
      throw ApiError.invalidTransition(`Only PENDING appointments can be approved (current status: ${current.status}).`);
    }
    const { now } = await sequenceRepo.currentDate(conn);
    await appointmentRepo.update(conn, id, { status: 'BOOKED', approvedBy: actor.id, approvedAt: now });
    await auditService.record(conn, {
      userId: actor.id,
      action: 'APPOINTMENT_APPROVED',
      entityType: 'APPOINTMENT',
      entityId: current.appointment_code,
      description: `Approved appointment ${current.appointment_code}`,
      metadata: { appointmentId: id },
      ipAddress: meta.ip,
    });
    const doctor = await doctorRepo.findById(current.doctor_id);
    return { departmentId: doctor ? Number(doctor.department_id) : null, patientId: Number(current.patient_id), date: current.appointment_date, time: String(current.appointment_time).slice(0, 5), code: current.appointment_code };
  });
  realtime.publishAppointmentUpdated(result.departmentId, { appointmentId: id, status: 'BOOKED', date: result.date, time: result.time }, result.patientId);
  return getAppointment(id);
}

export async function rescheduleAppointment(id, input, actor, meta = {}) {
  const result = await withTransaction(async (conn) => {
    const current = await appointmentRepo.lockById(conn, id);
    if (!current) throw new ApiError(404, 'NOT_FOUND', 'Appointment was not found.');
    if (!['PENDING', 'BOOKED'].includes(current.status)) {
      throw ApiError.invalidTransition(`Only PENDING or BOOKED appointments can be rescheduled (current status: ${current.status}).`);
    }
    const doctor = await doctorRepo.lockById(conn, current.doctor_id);
    if (!doctor) throw new ApiError(404, 'NOT_FOUND', 'Doctor was not found.');
    const { durationMinutes, appointmentTime } = await validateBookableSlot(
      conn,
      current.doctor_id,
      { date: input.date, time: input.time, durationMinutes: input.durationMinutes ?? undefined },
      id
    );
    await appointmentRepo.update(conn, id, {
      appointmentDate: input.date,
      appointmentTime,
      durationMinutes,
      reason: input.reason ? input.reason.trim() : current.reason,
    });
    await auditService.record(conn, {
      userId: actor.id,
      action: 'APPOINTMENT_RESCHEDULED',
      entityType: 'APPOINTMENT',
      entityId: current.appointment_code,
      description: `Rescheduled appointment ${current.appointment_code}`,
      metadata: {
        appointmentId: id,
        from: { date: current.appointment_date, time: String(current.appointment_time).slice(0, 5) },
        to: { date: input.date, time: input.time },
        reason: input.reason,
      },
      ipAddress: meta.ip,
    });
    return { departmentId: Number(doctor.department_id), code: current.appointment_code };
  });
  realtime.publishAppointmentUpdated(result.departmentId, { appointmentId: id, status: 'BOOKED', date: input.date, time: input.time, rescheduled: true });
  return getAppointment(id);
}

export async function cancelAppointment(id, input, actor, meta = {}) {
  const result = await withTransaction(async (conn) => {
    const current = await appointmentRepo.lockById(conn, id);
    if (!current) throw new ApiError(404, 'NOT_FOUND', 'Appointment was not found.');
    if (!['PENDING', 'BOOKED', 'CHECKED_IN'].includes(current.status)) {
      throw ApiError.invalidTransition(`Only PENDING, BOOKED or CHECKED_IN appointments can be cancelled (current status: ${current.status}).`);
    }
    if (current.status === 'CHECKED_IN') {
      const visit = await visitRepo.findByAppointmentId(conn, id);
      if (visit) {
        const active = await visitRepo.countActiveEntries(conn, visit.id);
        if (active > 0) {
          throw new ApiError(409, 'CONFLICT', 'This appointment is checked in and has an active queue entry. Cancel the queue entry first.', {
            visitId: Number(visit.id),
          });
        }
      }
    }
    const { now } = await sequenceRepo.currentDate(conn);
    await appointmentRepo.update(conn, id, {
      status: 'CANCELLED',
      cancelledBy: actor.id,
      cancelledAt: now,
      cancellationReason: input.reason.trim(),
    });
    await auditService.record(conn, {
      userId: actor.id,
      action: 'APPOINTMENT_CANCELLED',
      entityType: 'APPOINTMENT',
      entityId: current.appointment_code,
      description: `Cancelled appointment ${current.appointment_code}`,
      metadata: { appointmentId: id, reason: input.reason.trim() },
      ipAddress: meta.ip,
    });
    const doctor = await doctorRepo.findById(current.doctor_id);
    return {
      departmentId: doctor ? Number(doctor.department_id) : null,
      date: current.appointment_date,
      time: String(current.appointment_time).slice(0, 5),
    };
  });
  if (result.departmentId) {
    realtime.publishAppointmentUpdated(result.departmentId, {
      appointmentId: id,
      status: 'CANCELLED',
      date: result.date,
      time: result.time,
    });
  }
  return getAppointment(id);
}

export async function checkInAppointment(id, input, actor, meta = {}) {
  // The queue entry is created through the real engine; fail early when scheduling is down.
  queueService.assertEngineReady();

  const base = await withTransaction(async (conn) => {
    const current = await appointmentRepo.lockById(conn, id);
    if (!current) throw new ApiError(404, 'NOT_FOUND', 'Appointment was not found.');
    if (current.status !== 'BOOKED') {
      throw ApiError.invalidTransition(`Only BOOKED appointments can be checked in (current status: ${current.status}).`);
    }
    const existingVisit = await visitRepo.findByAppointmentId(conn, id);
    if (existingVisit) throw new ApiError(409, 'DUPLICATE_RECORD', 'This appointment already has a linked visit.');

    const doctor = await doctorRepo.lockById(conn, current.doctor_id);
    if (!doctor) throw new ApiError(404, 'NOT_FOUND', 'Doctor was not found.');
    const departmentId = input.departmentId ?? Number(doctor.department_id);
    const department = await departmentRepo.findByIdForUpdate(conn, departmentId);
    if (!department) throw new ApiError(404, 'NOT_FOUND', 'Department was not found.');
    if (!department.is_active) throw new ApiError(409, 'DEPARTMENT_INACTIVE', 'Department is inactive and cannot accept patients.');

    const { date, now } = await sequenceRepo.currentDate(conn);
    await appointmentRepo.update(conn, id, { status: 'CHECKED_IN', checkedInAt: now });
    const visitCode = await allocateVisitCode(conn, date);
    const visitId = await visitRepo.create(conn, {
      visitCode,
      patientId: current.patient_id,
      appointmentId: id,
      visitDate: date,
      chiefComplaint: current.reason ?? null,
      createdBy: actor.id,
    });
    await auditService.record(conn, {
      userId: actor.id,
      action: 'APPOINTMENT_CHECKED_IN',
      entityType: 'APPOINTMENT',
      entityId: current.appointment_code,
      description: `Checked in appointment ${current.appointment_code}`,
      metadata: { appointmentId: id, visitId, departmentId },
      ipAddress: meta.ip,
    });
    return { visitId, visitCode, departmentId, appointmentCode: current.appointment_code, appointmentDate: current.appointment_date };
  });

  let queueResult = null;
  try {
    queueResult = await queueService.checkIn(
      { visitId: base.visitId, departmentId: base.departmentId },
      actor,
      meta,
      { appointmentCheckIn: true }
    );
  } catch (err) {
    if (err instanceof ApiError && err.status >= 500) {
      throw new ApiError(503, 'ENGINE_UNAVAILABLE', 'The appointment and visit were saved, but the queue token could not be created because scheduling is unavailable. Retry check-in after recovery or add the visit to the queue manually.', {
        saved: true,
        appointmentId: id,
        visitId: base.visitId,
        departmentId: base.departmentId,
        tokenCreated: false,
      });
    }
    throw err;
  }

  const [appointment, visit] = await Promise.all([getAppointment(id), visitRepo.findById(base.visitId)]);
  realtime.publishAppointmentUpdated(base.departmentId, {
    appointmentId: id,
    status: 'CHECKED_IN',
    date: base.appointmentDate,
    time: String(appointment.time),
  });
  return { appointment, visit: mapVisit(visit), queue: queueResult };
}

export async function markNoShow(id, actor, meta = {}) {
  const result = await withTransaction(async (conn) => {
    const current = await appointmentRepo.lockById(conn, id);
    if (!current) throw new ApiError(404, 'NOT_FOUND', 'Appointment was not found.');
    if (current.status !== 'BOOKED') {
      throw ApiError.invalidTransition(`Only BOOKED appointments can be marked as no-show (current status: ${current.status}).`);
    }
    const { now } = await sequenceRepo.currentDate(conn);
    const scheduled = `${current.appointment_date} ${String(current.appointment_time)}`;
    if (scheduled > String(now)) {
      throw new ApiError(409, 'CONFLICT', 'No-show can only be recorded after the appointment time has passed.');
    }
    await appointmentRepo.update(conn, id, { status: 'NO_SHOW' });
    await auditService.record(conn, {
      userId: actor.id,
      action: 'APPOINTMENT_NO_SHOW',
      entityType: 'APPOINTMENT',
      entityId: current.appointment_code,
      description: `Marked appointment ${current.appointment_code} as no-show`,
      metadata: { appointmentId: id },
      ipAddress: meta.ip,
    });
    const doctor = await doctorRepo.findById(current.doctor_id);
    return {
      departmentId: doctor ? Number(doctor.department_id) : null,
      date: current.appointment_date,
      time: String(current.appointment_time).slice(0, 5),
    };
  });
  if (result.departmentId) {
    realtime.publishAppointmentUpdated(result.departmentId, { appointmentId: id, status: 'NO_SHOW', date: result.date, time: result.time });
  }
  return getAppointment(id);
}
