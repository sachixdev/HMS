// Service: medical records. Restricted to authorised clinical staff (DOCTOR / NURSE).
// Every read is written to the audit log. Doctors may read records of their own
// department or records they created; nurses have full clinical access.
import { withTransaction } from '../config/database.js';
import { ApiError } from '../utils/ApiError.js';
import { getPagination } from '../utils/pagination.js';
import { paginationMeta } from '../utils/response.js';
import { mapRecord } from '../utils/mappers.js';
import * as recordRepo from '../repositories/record.repo.js';
import * as visitRepo from '../repositories/visit.repo.js';
import * as auditService from './audit.service.js';

function canAccess(row, actor) {
  if (actor.role === 'NURSE') return true;
  if (actor.role !== 'DOCTOR') return false;
  if (Number(row.created_by) === actor.id) return true;
  if (actor.departmentId && row.doctor_department_id != null && Number(row.doctor_department_id) === actor.departmentId) return true;
  return false;
}

/** @param {string} action RECORD_VIEWED (reads) or other metadata-only audit action */
async function auditRead(entry) {
  try {
    await auditService.log(entry);
  } catch {
    // A failed audit write must not expose record content; the read already happened.
  }
}

export async function listRecords(query, actor, meta = {}) {
  const { page, limit } = getPagination(query);
  const doctorAccess = actor.role === 'DOCTOR'
    ? { userId: actor.id, departmentId: actor.departmentId ?? null }
    : null;
  const { rows, total } = await recordRepo.list({
    visitId: query.visitId ? Number(query.visitId) : undefined,
    patientId: query.patientId ? Number(query.patientId) : undefined,
    recordType: query.recordType || undefined,
    doctorAccess,
    page,
    limit,
  });
  await auditRead({
    userId: actor.id,
    action: 'RECORD_VIEWED',
    entityType: 'MEDICAL_RECORD',
    entityId: null,
    description: 'Listed medical records',
    metadata: { visitId: query.visitId ?? null, patientId: query.patientId ?? null, returned: rows.length },
    ipAddress: meta.ip,
  });
  return { items: rows.map(mapRecord), meta: paginationMeta({ page, limit, total }) };
}

export async function getRecord(id, actor, meta = {}) {
  const row = await recordRepo.findById(id);
  if (!row) throw new ApiError(404, 'NOT_FOUND', 'Medical record was not found.');
  if (!canAccess(row, actor)) throw new ApiError(403, 'FORBIDDEN', 'This medical record belongs to another department.');
  await auditRead({
    userId: actor.id,
    action: 'RECORD_VIEWED',
    entityType: 'MEDICAL_RECORD',
    entityId: String(id),
    description: 'Viewed medical record',
    metadata: { recordId: id, visitId: Number(row.visit_id) },
    ipAddress: meta.ip,
  });
  return mapRecord(row);
}

export async function createRecord(input, actor, meta = {}) {
  const recordId = await withTransaction(async (conn) => {
    const visit = await visitRepo.lockById(conn, input.visitId);
    if (!visit) throw new ApiError(404, 'NOT_FOUND', 'Visit was not found.');
    const doctorId = actor.role === 'DOCTOR' ? actor.doctorId : null;
    const id = await recordRepo.create(conn, {
      visitId: input.visitId,
      doctorId,
      recordType: input.recordType,
      title: input.title.trim(),
      content: input.content.trim(),
      bloodPressure: input.bloodPressure ? input.bloodPressure.trim() : null,
      temperatureC: input.temperatureC ?? null,
      pulseBpm: input.pulseBpm ?? null,
      weightKg: input.weightKg ?? null,
      heightCm: input.heightCm ?? null,
      createdBy: actor.id,
    });
    await auditService.record(conn, {
      userId: actor.id,
      action: 'RECORD_CREATED',
      entityType: 'MEDICAL_RECORD',
      entityId: String(id),
      description: `Created ${input.recordType} record for visit ${visit.visit_code}`,
      metadata: { recordId: id, visitId: input.visitId, recordType: input.recordType },
      ipAddress: meta.ip,
    });
    return id;
  });
  const row = await recordRepo.findById(recordId);
  return mapRecord(row);
}

export async function updateRecord(id, input, actor, meta = {}) {
  const fields = {};
  if (input.recordType !== undefined) fields.recordType = input.recordType;
  if (input.title !== undefined) fields.title = input.title.trim();
  if (input.content !== undefined) fields.content = input.content.trim();
  if (input.bloodPressure !== undefined) fields.bloodPressure = input.bloodPressure ? input.bloodPressure.trim() : null;
  if (input.temperatureC !== undefined) fields.temperatureC = input.temperatureC;
  if (input.pulseBpm !== undefined) fields.pulseBpm = input.pulseBpm;
  if (input.weightKg !== undefined) fields.weightKg = input.weightKg;
  if (input.heightCm !== undefined) fields.heightCm = input.heightCm;
  if (Object.keys(fields).length === 0) throw ApiError.badRequest('No updatable fields were supplied.');

  await withTransaction(async (conn) => {
    const [rows] = await conn.execute(
      `SELECT r.id, r.created_by, v.id AS visit_id, v.visit_code, doc.department_id AS doctor_department_id
         FROM medical_records r
         JOIN visits v ON v.id = r.visit_id
         LEFT JOIN doctors doc ON doc.id = r.doctor_id
        WHERE r.id = ? FOR UPDATE`,
      [id]
    );
    const current = rows[0];
    if (!current) throw new ApiError(404, 'NOT_FOUND', 'Medical record was not found.');
    if (!canAccess(current, actor)) throw new ApiError(403, 'FORBIDDEN', 'This medical record belongs to another department.');
    await recordRepo.update(conn, id, fields);
    await auditService.record(conn, {
      userId: actor.id,
      action: 'RECORD_UPDATED',
      entityType: 'MEDICAL_RECORD',
      entityId: String(id),
      description: `Updated medical record ${id}`,
      metadata: { recordId: id, fields: Object.keys(fields) },
      ipAddress: meta.ip,
    });
  });

  const row = await recordRepo.findById(id);
  return mapRecord(row);
}
