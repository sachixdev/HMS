// Row -> API DTO mappers. Keep response shapes consistent and hide internal columns.

const num = (v) => (v === null || v === undefined ? null : Number(v));
const hhmm = (t) => (typeof t === 'string' ? t.slice(0, 5) : t);
const toDate = (value) => (typeof value === 'string' ? new Date(value.replace(' ', 'T')) : value);

/** Minutes between two DATETIME strings ('YYYY-MM-DD HH:MM:SS'), or null. */
export function diffMinutes(from, to) {
  if (!from || !to) return null;
  const a = toDate(from);
  const b = toDate(to);
  if (!(a instanceof Date) || !(b instanceof Date) || Number.isNaN(a.getTime()) || Number.isNaN(b.getTime())) return null;
  return Number(((b.getTime() - a.getTime()) / 60000).toFixed(2));
}

export function mapUser(row) {
  return {
    id: Number(row.id),
    fullName: row.full_name,
    email: row.email,
    phone: row.phone ?? null,
    role: row.role,
    isActive: Boolean(row.is_active),
    patientId: row.patient_id != null ? Number(row.patient_id) : null,
    patientCode: row.patient_code ?? null,
    lastLoginAt: row.last_login_at ?? null,
    createdAt: row.created_at ?? null,
  };
}

export function mapPatient(row) {
  return {
    id: Number(row.id),
    patientCode: row.patient_code,
    fullName: row.full_name,
    dateOfBirth: row.date_of_birth,
    gender: row.gender,
    phone: row.phone,
    email: row.email ?? null,
    address: row.address ?? null,
    bloodGroup: row.blood_group,
    emergencyContactName: row.emergency_contact_name ?? null,
    emergencyContactPhone: row.emergency_contact_phone ?? null,
    createdAt: row.created_at ?? null,
    updatedAt: row.updated_at ?? null,
  };
}

export function mapDepartment(row) {
  return {
    id: Number(row.id),
    code: row.code,
    name: row.name,
    description: row.description ?? null,
    location: row.location ?? null,
    isActive: Boolean(row.is_active),
    createdAt: row.created_at ?? null,
    updatedAt: row.updated_at ?? null,
  };
}

export function mapDepartmentWithCounts(row) {
  const waitingCount = Number(row.waiting_count ?? 0);
  const calledCount = Number(row.called_count ?? 0);
  const inConsultationCount = Number(row.in_consultation_count ?? 0);
  return {
    ...mapDepartment(row),
    waitingCount,
    calledCount,
    inConsultationCount,
    todayCount: Number(row.today_count ?? 0),
    doctorCount: Number(row.doctor_count ?? 0),
    availableDoctorCount: Number(row.available_doctor_count ?? 0),
    inConsultationToken: row.in_consultation_token ?? null,
    isIdle: waitingCount + calledCount + inConsultationCount === 0,
  };
}

export function mapSchedule(row) {
  return {
    id: Number(row.id),
    doctorId: Number(row.doctor_id),
    dayOfWeek: Number(row.day_of_week),
    startTime: hhmm(row.start_time),
    endTime: hhmm(row.end_time),
    slotMinutes: Number(row.slot_minutes),
    isActive: Boolean(row.is_active),
  };
}

export function mapDoctor(row) {
  return {
    id: Number(row.id),
    fullName: row.full_name,
    email: row.email ?? null,
    phone: row.phone ?? null,
    departmentId: Number(row.department_id),
    departmentCode: row.department_code,
    departmentName: row.department_name,
    departmentActive: Boolean(row.department_active),
    specialization: row.specialization,
    licenseNumber: row.license_number,
    roomNumber: row.room_number ?? null,
    isAvailable: Boolean(row.is_available),
    isActive: row.is_active !== undefined ? Boolean(row.is_active) : true,
    createdAt: row.created_at ?? null,
    updatedAt: row.updated_at ?? null,
  };
}

export function mapAppointment(row) {
  return {
    id: Number(row.id),
    appointmentCode: row.appointment_code,
    patientId: Number(row.patient_id),
    patientCode: row.patient_code,
    patientName: row.patient_name,
    doctorId: Number(row.doctor_id),
    doctorName: row.doctor_name,
    doctorRoom: row.doctor_room ?? null,
    departmentId: Number(row.department_id),
    departmentCode: row.department_code,
    departmentName: row.department_name,
    date: row.appointment_date,
    time: hhmm(row.appointment_time),
    durationMinutes: Number(row.duration_minutes),
    reason: row.reason ?? null,
    status: row.status,
    bookedBy: row.booked_by != null ? Number(row.booked_by) : null,
    bookedByName: row.booked_by_name ?? null,
    approvedBy: row.approved_by != null ? Number(row.approved_by) : null,
    approvedAt: row.approved_at ?? null,
    checkedInAt: row.checked_in_at ?? null,
    cancelledBy: row.cancelled_by != null ? Number(row.cancelled_by) : null,
    cancelledByName: row.cancelled_by_name ?? null,
    cancelledAt: row.cancelled_at ?? null,
    cancellationReason: row.cancellation_reason ?? null,
    createdAt: row.created_at ?? null,
    updatedAt: row.updated_at ?? null,
  };
}

export function mapVisit(row) {
  return {
    id: Number(row.id),
    visitCode: row.visit_code,
    patientId: Number(row.patient_id),
    patientCode: row.patient_code,
    patientName: row.patient_name,
    appointmentId: row.appointment_id != null ? Number(row.appointment_id) : null,
    appointmentCode: row.appointment_code ?? null,
    visitDate: row.visit_date,
    chiefComplaint: row.chief_complaint ?? null,
    status: row.status,
    createdBy: row.created_by != null ? Number(row.created_by) : null,
    createdByName: row.created_by_name ?? null,
    createdAt: row.created_at ?? null,
    closedAt: row.closed_at ?? null,
  };
}

/** Queue entry row (with joins) -> API DTO. */
export function mapQueueEntry(row) {
  return {
    id: Number(row.id),
    tokenId: row.token_id,
    tokenNumber: Number(row.token_number),
    tokenDate: row.token_date,
    visitId: Number(row.visit_id),
    visitCode: row.visit_code ?? null,
    chiefComplaint: row.chief_complaint ?? null,
    departmentId: Number(row.department_id),
    departmentCode: row.department_code,
    departmentName: row.department_name,
    patientId: Number(row.patient_id),
    patientCode: row.patient_code,
    patientName: row.patient_name,
    priorityLevel: Number(row.priority_level),
    priorityName: row.priority_name,
    priorityColor: row.priority_color ?? null,
    priorityReason: row.priority_reason ?? null,
    arrivalSequence: Number(row.arrival_sequence),
    status: row.status,
    checkInTime: row.check_in_time,
    calledTime: row.called_time ?? null,
    consultationStartTime: row.consultation_start_time ?? null,
    completionTime: row.completion_time ?? null,
    assignedDoctorId: row.assigned_doctor_id != null ? Number(row.assigned_doctor_id) : null,
    assignedDoctorName: row.assigned_doctor_name ?? null,
    assignedDoctorRoom: row.assigned_doctor_room ?? null,
    transferredToEntryId: row.transferred_to_entry_id != null ? Number(row.transferred_to_entry_id) : null,
    transferredToTokenId: row.transferred_to_token_id ?? null,
    waitMinutes: diffMinutes(row.check_in_time, row.called_time ?? null),
  };
}

export function mapHistory(row) {
  return {
    id: Number(row.id),
    queueEntryId: Number(row.queue_entry_id),
    previousPriority: row.previous_priority != null ? Number(row.previous_priority) : null,
    previousPriorityName: row.previous_priority_name ?? null,
    newPriority: Number(row.new_priority),
    newPriorityName: row.new_priority_name,
    changeType: row.change_type,
    reason: row.reason,
    clinicalAuthorizer: row.clinical_authorizer ?? null,
    isDemoScenario: Boolean(row.is_demo_scenario),
    changedBy: Number(row.changed_by),
    changedByName: row.changed_by_name ?? null,
    changedAt: row.changed_at,
  };
}

export function mapRecord(row) {
  return {
    id: Number(row.id),
    visitId: Number(row.visit_id),
    visitCode: row.visit_code ?? null,
    patientId: Number(row.patient_id),
    patientCode: row.patient_code,
    patientName: row.patient_name,
    doctorId: row.doctor_id != null ? Number(row.doctor_id) : null,
    doctorName: row.doctor_name ?? null,
    recordType: row.record_type,
    title: row.title,
    content: row.content,
    bloodPressure: row.blood_pressure ?? null,
    temperatureC: row.temperature_c != null ? Number(row.temperature_c) : null,
    pulseBpm: row.pulse_bpm != null ? Number(row.pulse_bpm) : null,
    weightKg: row.weight_kg != null ? Number(row.weight_kg) : null,
    heightCm: row.height_cm != null ? Number(row.height_cm) : null,
    isReleased: Boolean(row.is_released),
    releasedAt: row.released_at ?? null,
    releasedBy: row.released_by != null ? Number(row.released_by) : null,
    clinicalAuthorizer: row.clinical_authorizer ?? null,
    isClinicalLocked: Boolean(row.is_clinical_locked),
    createdBy: Number(row.created_by),
    createdByName: row.created_by_name ?? null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

/** Normalise a C++ engine queue entry to API camelCase. */
export function mapEngineEntry(entry) {
  return {
    queueEntryId: entry.queueEntryId,
    patientId: Number(entry.patientId),
    visitId: Number(entry.visitId),
    tokenNumber: Number(entry.tokenNumber),
    departmentId: Number(entry.departmentId),
    priorityLevel: Number(entry.priorityLevel),
    priorityName: entry.priorityName,
    arrivalSequence: Number(entry.arrivalSequence),
  };
}

export { num };
