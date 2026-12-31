// Service: medical records.
// - ADMIN manages authorized administrative operations (listing, documenting with
//   clinical authorization, locking clinical assessments, releasing/unreleasing to
//   patient portal). Locked clinical assessments cannot be modified.
// - PATIENT can only read their own released medical records (is_released = 1).
import { withTransaction } from '../config/database.js';
import { ApiError } from '../utils/ApiError.js';
import { getPagination } from '../utils/pagination.js';
import { paginationMeta } from '../utils/response.js';
import { mapRecord } from '../utils/mappers.js';
import * as recordRepo from '../repositories/record.repo.js';
import * as visitRepo from '../repositories/visit.repo.js';
import * as notificationRepo from '../repositories/notification.repo.js';
import * as patientRepo from '../repositories/patient.repo.js';
import * as auditService from './audit.service.js';
import * as realtime from './realtime.service.js';

async function auditRead(entry) {
  try {
    await auditService.log(entry);
  } catch {
    /* ignore */
  }
}

export async function listRecords(query, actor, meta = {}) {
  const { page, limit } = getPagination(query);
  const { rows, total } = await recordRepo.list({
    visitId: query.visitId ? Number(query.visitId) : undefined,
    patientId: query.patientId ? Number(query.patientId) : undefined,
    recordType: query.recordType || undefined,
    releasedOnly: actor.role === 'PATIENT',
    page,
    limit,
  });
  await auditRead({
    userId: actor.id,
    action: 'RECORD_VIEWED',
    entityType: 'MEDICAL_RECORD',
    entityId: null,
    description: `${actor.role} listed medical records`,
    metadata: { visitId: query.visitId ?? null, patientId: query.patientId ?? null, returned: rows.length },
    ipAddress: meta.ip,
  });
  return { items: rows.map(mapRecord), meta: paginationMeta({ page, limit, total }) };
}

export async function getRecord(id, actor, meta = {}) {
  const row = await recordRepo.findById(id);
  if (!row) throw new ApiError(404, 'NOT_FOUND', 'Medical record was not found.');
  if (actor.role === 'PATIENT') {
    if (Number(row.patient_id) !== actor.patientId || !row.is_released) {
      throw ApiError.forbidden('You do not have access to this medical record.');
    }
  }
  await auditRead({
    userId: actor.id,
    action: 'RECORD_VIEWED',
    entityType: 'MEDICAL_RECORD',
    entityId: String(id),
    description: `${actor.role} viewed medical record`,
    metadata: { recordId: id, visitId: Number(row.visit_id) },
    ipAddress: meta.ip,
  });
  return mapRecord(row);
}

export async function createRecord(input, actor, meta = {}) {
  const recordId = await withTransaction(async (conn) => {
    const visit = await visitRepo.lockById(conn, input.visitId);
    if (!visit) throw new ApiError(404, 'NOT_FOUND', 'Visit was not found.');
    const isReleased = Boolean(input.isReleased);
    const id = await recordRepo.create(conn, {
      visitId: input.visitId,
      doctorId: input.doctorId ? Number(input.doctorId) : null,
      recordType: input.recordType,
      title: input.title.trim(),
      content: input.content.trim(),
      bloodPressure: input.bloodPressure ? input.bloodPressure.trim() : null,
      temperatureC: input.temperatureC ?? null,
      pulseBpm: input.pulseBpm ?? null,
      weightKg: input.weightKg ?? null,
      heightCm: input.heightCm ?? null,
      isReleased,
      releasedAt: isReleased ? new Date() : null,
      releasedBy: isReleased ? actor.id : null,
      clinicalAuthorizer: input.clinicalAuthorizer ? input.clinicalAuthorizer.trim() : null,
      isClinicalLocked: Boolean(input.isClinicalLocked),
      createdBy: actor.id,
    });
    await auditService.record(conn, {
      userId: actor.id,
      action: 'RECORD_CREATED',
      entityType: 'MEDICAL_RECORD',
      entityId: String(id),
      description: `Created ${input.recordType} record for visit ${visit.visit_code}`,
      metadata: { recordId: id, visitId: input.visitId, recordType: input.recordType, isReleased },
      ipAddress: meta.ip,
    });
    return { id, patientId: Number(visit.patient_id), isReleased };
  });

  if (recordId.isReleased) {
    const patient = await patientRepo.findById(recordId.patientId);
    if (patient?.user_id) {
      const notifId = await notificationRepo.create(null, {
        userId: Number(patient.user_id),
        title: 'Medical record released',
        message: `A new record ("${input.title.trim()}") has been released to your patient portal.`,
        type: 'INFO',
        link: '/patient/records.html',
      });
      realtime.publishNotification({
        userId: Number(patient.user_id),
        notification: { id: notifId, title: 'Medical record released', type: 'INFO' },
      });
    }
  }
  return mapRecord(await recordRepo.findById(recordId.id));
}

export async function updateRecord(id, input, actor, meta = {}) {
  const result = await withTransaction(async (conn) => {
    const [rows] = await conn.execute(
      `SELECT r.id, r.is_clinical_locked, r.is_released, r.title, v.patient_id
         FROM medical_records r
         JOIN visits v ON v.id = r.visit_id
        WHERE r.id = ? FOR UPDATE`,
      [id]
    );
    const current = rows[0];
    if (!current) throw new ApiError(404, 'NOT_FOUND', 'Medical record was not found.');

    const fields = {};
    const clinicalKeys = ['recordType', 'title', 'content', 'bloodPressure', 'temperatureC', 'pulseBpm', 'weightKg', 'heightCm'];
    const editingClinical = clinicalKeys.some((k) => input[k] !== undefined);
    if (current.is_clinical_locked && editingClinical) {
      throw new ApiError(403, 'CLINICAL_LOCKED', 'This clinical assessment is locked and cannot be modified by an administrator.');
    }

    if (input.recordType !== undefined) fields.recordType = input.recordType;
    if (input.title !== undefined) fields.title = input.title.trim();
    if (input.content !== undefined) fields.content = input.content.trim();
    if (input.bloodPressure !== undefined) fields.bloodPressure = input.bloodPressure ? input.bloodPressure.trim() : null;
    if (input.temperatureC !== undefined) fields.temperatureC = input.temperatureC;
    if (input.pulseBpm !== undefined) fields.pulseBpm = input.pulseBpm;
    if (input.weightKg !== undefined) fields.weightKg = input.weightKg;
    if (input.heightCm !== undefined) fields.heightCm = input.heightCm;
    if (input.clinicalAuthorizer !== undefined) fields.clinicalAuthorizer = input.clinicalAuthorizer ? input.clinicalAuthorizer.trim() : null;
    if (input.isClinicalLocked !== undefined) {
      fields.isClinicalLocked = input.isClinicalLocked ? 1 : 0;
    }
    let newlyReleased = false;
    if (input.isReleased !== undefined) {
      fields.isReleased = input.isReleased ? 1 : 0;
      fields.releasedAt = input.isReleased ? new Date() : null;
      fields.releasedBy = input.isReleased ? actor.id : null;
      newlyReleased = Boolean(input.isReleased) && !current.is_released;
    }

    if (Object.keys(fields).length === 0) throw ApiError.badRequest('No updatable fields were supplied.');
    await recordRepo.update(conn, id, fields);
    await auditService.record(conn, {
      userId: actor.id,
      action: newlyReleased ? 'RECORD_RELEASED' : 'RECORD_UPDATED',
      entityType: 'MEDICAL_RECORD',
      entityId: String(id),
      description: newlyReleased ? `Released medical record ${id} to patient` : `Updated medical record ${id}`,
      metadata: { recordId: id, fields: Object.keys(fields) },
      ipAddress: meta.ip,
    });
    return { patientId: Number(current.patient_id), newlyReleased, title: fields.title || current.title };
  });

  if (result.newlyReleased) {
    const patient = await patientRepo.findById(result.patientId);
    if (patient?.user_id) {
      const notifId = await notificationRepo.create(null, {
        userId: Number(patient.user_id),
        title: 'Medical record released',
        message: `Your medical record "${result.title}" is now available to view.`,
        type: 'INFO',
        link: '/patient/records.html',
      });
      realtime.publishNotification({
        userId: Number(patient.user_id),
        notification: { id: notifId, title: 'Medical record released', type: 'INFO' },
      });
    }
  }
  return mapRecord(await recordRepo.findById(id));
}
