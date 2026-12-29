// Service: visits (walk-in creation, listing, details, closing).
import { withTransaction } from '../config/database.js';
import { ApiError } from '../utils/ApiError.js';
import { getPagination } from '../utils/pagination.js';
import { paginationMeta } from '../utils/response.js';
import { mapVisit, diffMinutes } from '../utils/mappers.js';
import * as visitRepo from '../repositories/visit.repo.js';
import * as patientRepo from '../repositories/patient.repo.js';
import * as sequenceRepo from '../repositories/sequence.repo.js';
import * as auditService from './audit.service.js';

/** Generate the next visit code for a date. Must be called inside a transaction. */
export async function allocateVisitCode(conn, date) {
  const seq = await sequenceRepo.nextVisitCode(conn, date);
  return `VIS-${date.replaceAll('-', '')}-${String(seq).padStart(3, '0')}`;
}

export async function listVisits(query) {
  const { page, limit } = getPagination(query);
  const { rows, total } = await visitRepo.list({
    status: query.status || undefined,
    date: query.date || undefined,
    patientId: query.patientId ? Number(query.patientId) : undefined,
    page,
    limit,
  });
  return { items: rows.map(mapVisit), meta: paginationMeta({ page, limit, total }) };
}

export async function getVisit(id, actor) {
  const row = await visitRepo.findById(id);
  if (!row) throw new ApiError(404, 'NOT_FOUND', 'Visit was not found.');
  const entries = await visitRepo.entriesByVisit(id);
  const isClinical = ['DOCTOR', 'NURSE'].includes(actor?.role);
  const records = isClinical ? await visitRepo.recordsByVisit(id) : [];
  return {
    ...mapVisit(row),
    queueEntries: entries.map((e) => ({
      id: Number(e.id),
      tokenId: e.token_id,
      tokenNumber: Number(e.token_number),
      tokenDate: e.token_date,
      departmentId: Number(e.department_id),
      departmentCode: e.department_code,
      departmentName: e.department_name,
      priorityLevel: Number(e.priority_level),
      priorityName: e.priority_name,
      status: e.status,
      arrivalSequence: Number(e.arrival_sequence),
      checkInTime: e.check_in_time,
      calledTime: e.called_time ?? null,
      consultationStartTime: e.consultation_start_time ?? null,
      completionTime: e.completion_time ?? null,
      assignedDoctorId: e.assigned_doctor_id != null ? Number(e.assigned_doctor_id) : null,
      assignedDoctorName: e.assigned_doctor_name ?? null,
      waitMinutes: diffMinutes(e.check_in_time, e.called_time ?? null),
    })),
    records: isClinical
      ? records.map((r) => ({
          id: Number(r.id),
          recordType: r.record_type,
          title: r.title,
          createdAt: r.created_at,
          updatedAt: r.updated_at,
        }))
      : undefined,
    recordsRestricted: !isClinical,
  };
}

export async function createVisit(input, actor, meta = {}) {
  const visitId = await withTransaction(async (conn) => {
    const patient = await patientRepo.lockById(conn, input.patientId);
    if (!patient) throw new ApiError(404, 'NOT_FOUND', 'Patient was not found.');
    const { date } = await sequenceRepo.currentDate(conn);
    const visitCode = await allocateVisitCode(conn, date);
    const id = await visitRepo.create(conn, {
      visitCode,
      patientId: input.patientId,
      appointmentId: null,
      visitDate: date,
      chiefComplaint: input.chiefComplaint ? input.chiefComplaint.trim() : null,
      createdBy: actor.id,
    });
    await auditService.record(conn, {
      userId: actor.id,
      action: 'VISIT_CREATED',
      entityType: 'VISIT',
      entityId: visitCode,
      description: `Created walk-in visit ${visitCode}`,
      metadata: { visitId: id, patientId: input.patientId },
      ipAddress: meta.ip,
    });
    return id;
  });
  return getVisit(visitId, actor);
}

export async function closeVisit(id, actor, meta = {}) {
  await withTransaction(async (conn) => {
    const visit = await visitRepo.lockById(conn, id);
    if (!visit) throw new ApiError(404, 'NOT_FOUND', 'Visit was not found.');
    if (visit.status !== 'OPEN') throw ApiError.invalidTransition(`Only OPEN visits can be closed (current status: ${visit.status}).`);
    const active = await visitRepo.countActiveEntries(conn, id);
    if (active > 0) {
      throw new ApiError(409, 'CONFLICT', `Visit still has ${active} active queue entr${active === 1 ? 'y' : 'ies'} in a department queue. Complete, cancel or transfer them first.`, { activeQueueEntries: active });
    }
    await visitRepo.close(conn, id);
    await auditService.record(conn, {
      userId: actor.id,
      action: 'VISIT_CLOSED',
      entityType: 'VISIT',
      entityId: visit.visit_code,
      description: `Closed visit ${visit.visit_code}`,
      metadata: { visitId: id },
      ipAddress: meta.ip,
    });
  });
  return getVisit(id, actor);
}
