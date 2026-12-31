// Service: patient self-service portal.
// Every single query and mutation is strictly scoped to actor.patientId.
import { ApiError } from '../utils/ApiError.js';
import { getPagination } from '../utils/pagination.js';
import { paginationMeta } from '../utils/response.js';
import { mapPatient } from '../utils/mappers.js';
import * as patientRepo from '../repositories/patient.repo.js';
import * as appointmentRepo from '../repositories/appointment.repo.js';
import * as departmentRepo from '../repositories/department.repo.js';
import * as doctorService from './doctor.service.js';
import * as appointmentService from './appointment.service.js';
import * as patientService from './patient.service.js';
import * as queueService from './queue.service.js';
import * as recordService from './record.service.js';
import * as notificationService from './notification.service.js';

function requireLinkedPatient(actor) {
  if (!actor?.patientId) {
    throw ApiError.forbidden('No patient profile is linked to this account.');
  }
  return Number(actor.patientId);
}

export async function getDashboard(actor) {
  const patientId = requireLinkedPatient(actor);
  const [appts, queueStatus, visits, notifications] = await Promise.all([
    patientService.getPatientAppointments(patientId, { page: 1, limit: 20 }),
    queueService.getPatientQueueStatus(patientId),
    patientService.getPatientVisits(patientId, { page: 1, limit: 5 }),
    notificationService.listMine(actor, { page: 1, limit: 5 }),
  ]);
  const upcomingAppointments = appts.appointments.filter((a) => ['PENDING', 'BOOKED', 'CHECKED_IN'].includes(a.status));
  return {
    patient: appts.patient,
    upcomingAppointments: upcomingAppointments.slice(0, 5),
    upcomingCount: upcomingAppointments.length,
    activeToken: queueStatus.activeToken,
    tracking: queueStatus.tracking,
    recentVisits: visits.visits,
    recentNotifications: notifications.items,
    unreadNotifications: notifications.meta.unreadCount,
    generatedAt: new Date().toISOString(),
  };
}

export async function listMyAppointments(actor, query) {
  const patientId = requireLinkedPatient(actor);
  return appointmentService.listAppointments({ ...query, patientId });
}

export async function bookMyAppointment(actor, input, meta = {}) {
  const patientId = requireLinkedPatient(actor);
  return appointmentService.bookAppointment({ ...input, patientId }, actor, meta);
}

export async function rescheduleMyAppointment(actor, id, input, meta = {}) {
  const patientId = requireLinkedPatient(actor);
  const existing = await appointmentRepo.findById(id);
  if (!existing) throw new ApiError(404, 'NOT_FOUND', 'Appointment was not found.');
  if (Number(existing.patient_id) !== patientId) throw ApiError.forbidden('You can only modify your own appointments.');
  return appointmentService.rescheduleAppointment(id, input, actor, meta);
}

export async function cancelMyAppointment(actor, id, input, meta = {}) {
  const patientId = requireLinkedPatient(actor);
  const existing = await appointmentRepo.findById(id);
  if (!existing) throw new ApiError(404, 'NOT_FOUND', 'Appointment was not found.');
  if (Number(existing.patient_id) !== patientId) throw ApiError.forbidden('You can only cancel your own appointments.');
  return appointmentService.cancelAppointment(id, input, actor, meta);
}

export async function getMyQueue(actor) {
  const patientId = requireLinkedPatient(actor);
  return queueService.getPatientQueueStatus(patientId);
}

export async function listMyVisits(actor, query) {
  const patientId = requireLinkedPatient(actor);
  return patientService.getPatientVisits(patientId, query);
}

export async function listMyRecords(actor, query, meta = {}) {
  const patientId = requireLinkedPatient(actor);
  return recordService.listRecords({ ...query, patientId }, actor, meta);
}

export async function getMyRecord(actor, id, meta = {}) {
  requireLinkedPatient(actor);
  return recordService.getRecord(id, actor, meta);
}

export async function getMyProfile(actor) {
  const patientId = requireLinkedPatient(actor);
  const row = await patientRepo.findById(patientId);
  if (!row) throw new ApiError(404, 'NOT_FOUND', 'Patient profile was not found.');
  return mapPatient(row);
}

export async function updateMyProfile(actor, input, meta = {}) {
  const patientId = requireLinkedPatient(actor);
  // Patients can update permitted personal details only.
  const allowed = {};
  for (const key of ['fullName', 'phone', 'address', 'emergencyContactName', 'emergencyContactPhone']) {
    if (input[key] !== undefined) allowed[key] = input[key];
  }
  return patientService.updatePatient(patientId, allowed, actor, meta);
}

export async function listDoctors(query) {
  return doctorService.listPublicDoctors(query);
}

export async function listDepartments() {
  const rows = await departmentRepo.listWithCounts({ includeInactive: false });
  return rows.map((r) => ({
    id: Number(r.id),
    code: r.code,
    name: r.name,
    description: r.description ?? null,
    location: r.location ?? null,
    doctorCount: Number(r.doctor_count ?? 0),
    availableDoctorCount: Number(r.available_doctor_count ?? 0),
    waitingCount: Number(r.waiting_count ?? 0),
  }));
}
