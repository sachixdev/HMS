// Service: patient registration, search, updates and history.
import { withTransaction } from '../config/database.js';
import { ApiError } from '../utils/ApiError.js';
import { getPagination } from '../utils/pagination.js';
import { paginationMeta } from '../utils/response.js';
import { mapPatient, diffMinutes } from '../utils/mappers.js';
import * as patientRepo from '../repositories/patient.repo.js';
import * as sequenceRepo from '../repositories/sequence.repo.js';
import * as auditService from './audit.service.js';

function duplicateError(dup, candidate) {
  const matchedOn = [];
  if (dup.phone === candidate.phone) matchedOn.push('phone');
  if (candidate.email && dup.email && String(dup.email).toLowerCase() === String(candidate.email).toLowerCase()) matchedOn.push('email');
  if (
    String(dup.full_name).toLowerCase() === String(candidate.fullName).toLowerCase() &&
    String(dup.date_of_birth) === String(candidate.dateOfBirth)
  ) {
    matchedOn.push('name and date of birth');
  }
  return new ApiError(
    409,
    'DUPLICATE_RECORD',
    'A patient with the same phone number, e-mail or name and date of birth is already registered.',
    { existingPatientId: Number(dup.id), existingPatientCode: dup.patient_code, matchedOn }
  );
}

export async function listPatients(query) {
  const { page, limit } = getPagination(query);
  const { rows, total } = await patientRepo.list({
    search: query.search?.trim() || undefined,
    gender: query.gender || undefined,
    bloodGroup: query.bloodGroup || undefined,
    page,
    limit,
  });
  return { items: rows.map(mapPatient), meta: paginationMeta({ page, limit, total }) };
}

export async function getPatient(id) {
  const row = await patientRepo.findById(id);
  if (!row) throw new ApiError(404, 'NOT_FOUND', 'Patient was not found.');
  const history = await patientRepo.visitsByPatient(id, { page: 1, limit: 20 });
  const activeVisits = history.visits
    .filter((v) => v.status === 'OPEN')
    .map((v) => ({
      id: Number(v.id),
      visitCode: v.visit_code,
      visitDate: v.visit_date,
      chiefComplaint: v.chief_complaint ?? null,
      openedAt: v.created_at,
    }));
  return { ...mapPatient(row), activeVisits };
}

export async function createPatient(input, actor, meta = {}) {
  const candidate = {
    fullName: input.fullName.trim().replace(/\s+/g, ' '),
    dateOfBirth: input.dateOfBirth,
    gender: input.gender,
    phone: input.phone.trim(),
    email: input.email ? input.email.trim().toLowerCase() : null,
    address: input.address ? input.address.trim() : null,
    bloodGroup: input.bloodGroup || 'UNKNOWN',
    emergencyContactName: input.emergencyContactName ? input.emergencyContactName.trim() : null,
    emergencyContactPhone: input.emergencyContactPhone ? input.emergencyContactPhone.trim() : null,
  };

  const patientId = await withTransaction(async (conn) => {
    // Serialise registrations on the patient sequence row, then check duplicates.
    const seq = await sequenceRepo.nextPatientCode(conn);
    const dup = await patientRepo.findDuplicate(conn, candidate);
    if (dup) throw duplicateError(dup, candidate);
    const patientCode = `PT-${String(seq).padStart(6, '0')}`;
    const id = await patientRepo.create(conn, { ...candidate, patientCode, createdBy: actor.id });
    await auditService.record(conn, {
      userId: actor.id,
      action: 'PATIENT_REGISTERED',
      entityType: 'PATIENT',
      entityId: patientCode,
      description: `Registered patient ${patientCode}`,
      metadata: { patientId: id },
      ipAddress: meta.ip,
    });
    return id;
  });

  return getPatient(patientId);
}

export async function updatePatient(id, input, actor, meta = {}) {
  const fields = {};
  if (input.fullName !== undefined) fields.fullName = input.fullName.trim().replace(/\s+/g, ' ');
  if (input.dateOfBirth !== undefined) fields.dateOfBirth = input.dateOfBirth;
  if (input.gender !== undefined) fields.gender = input.gender;
  if (input.phone !== undefined) fields.phone = input.phone.trim();
  if (input.email !== undefined) fields.email = input.email ? input.email.trim().toLowerCase() : null;
  if (input.address !== undefined) fields.address = input.address ? input.address.trim() : null;
  if (input.bloodGroup !== undefined) fields.bloodGroup = input.bloodGroup;
  if (input.emergencyContactName !== undefined) fields.emergencyContactName = input.emergencyContactName ? input.emergencyContactName.trim() : null;
  if (input.emergencyContactPhone !== undefined) fields.emergencyContactPhone = input.emergencyContactPhone ? input.emergencyContactPhone.trim() : null;

  if (Object.keys(fields).length === 0) throw ApiError.badRequest('No updatable fields were supplied.');

  await withTransaction(async (conn) => {
    const current = await patientRepo.lockById(conn, id);
    if (!current) throw new ApiError(404, 'NOT_FOUND', 'Patient was not found.');
    const merged = {
      phone: fields.phone ?? current.phone,
      email: fields.email !== undefined ? fields.email : current.email,
      fullName: fields.fullName ?? current.full_name,
      dateOfBirth: fields.dateOfBirth ?? current.date_of_birth,
    };
    if (fields.phone !== undefined || fields.email !== undefined || fields.fullName !== undefined || fields.dateOfBirth !== undefined) {
      const dup = await patientRepo.findDuplicate(conn, { ...merged, excludeId: id });
      if (dup) throw duplicateError(dup, merged);
    }
    await patientRepo.update(conn, id, fields);
    await auditService.record(conn, {
      userId: actor.id,
      action: 'PATIENT_UPDATED',
      entityType: 'PATIENT',
      entityId: current.patient_code,
      description: `Updated patient ${current.patient_code}`,
      metadata: { patientId: id, fields: Object.keys(fields) },
      ipAddress: meta.ip,
    });
  });

  return getPatient(id);
}

export async function getPatientVisits(id, query) {
  const patient = await patientRepo.findById(id);
  if (!patient) throw new ApiError(404, 'NOT_FOUND', 'Patient was not found.');
  const { page, limit } = getPagination(query);
  const { visits, entries, total } = await patientRepo.visitsByPatient(id, { page, limit });
  const entriesByVisit = new Map();
  for (const e of entries) {
    const key = Number(e.visit_id);
    if (!entriesByVisit.has(key)) entriesByVisit.set(key, []);
    entriesByVisit.get(key).push({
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
      checkInTime: e.check_in_time,
      calledTime: e.called_time ?? null,
      consultationStartTime: e.consultation_start_time ?? null,
      completionTime: e.completion_time ?? null,
      assignedDoctorName: e.assigned_doctor_name ?? null,
      waitMinutes: diffMinutes(e.check_in_time, e.called_time ?? null),
    });
  }
  return {
    patient: { id: Number(patient.id), patientCode: patient.patient_code, fullName: patient.full_name },
    visits: visits.map((v) => ({
      id: Number(v.id),
      visitCode: v.visit_code,
      visitDate: v.visit_date,
      chiefComplaint: v.chief_complaint ?? null,
      status: v.status,
      appointmentId: v.appointment_id != null ? Number(v.appointment_id) : null,
      appointmentCode: v.appointment_code ?? null,
      createdAt: v.created_at,
      closedAt: v.closed_at ?? null,
      queueEntries: entriesByVisit.get(Number(v.id)) ?? [],
    })),
    meta: paginationMeta({ page, limit, total }),
  };
}

export async function getPatientAppointments(id, query) {
  const patient = await patientRepo.findById(id);
  if (!patient) throw new ApiError(404, 'NOT_FOUND', 'Patient was not found.');
  const { page, limit } = getPagination(query);
  const { rows, total } = await patientRepo.appointmentsByPatient(id, { page, limit });
  return {
    patient: { id: Number(patient.id), patientCode: patient.patient_code, fullName: patient.full_name },
    appointments: rows.map((a) => ({
      id: Number(a.id),
      appointmentCode: a.appointment_code,
      date: a.appointment_date,
      time: typeof a.appointment_time === 'string' ? a.appointment_time.slice(0, 5) : a.appointment_time,
      durationMinutes: Number(a.duration_minutes),
      status: a.status,
      reason: a.reason ?? null,
      doctorId: Number(a.doctor_id),
      doctorName: a.doctor_name,
      departmentCode: a.department_code,
      departmentName: a.department_name,
    })),
    meta: paginationMeta({ page, limit, total }),
  };
}
