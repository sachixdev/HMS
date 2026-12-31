// Real-time publishing helpers. Broadcast only after DB commit + C++ heap sync.
import { getIO, ROOMS } from '../realtime/socket.js';
import { logger } from '../utils/logger.js';

function emit(room, event, payload) {
  const io = getIO();
  if (!io) return;
  try {
    io.to(room).emit(event, payload);
  } catch (err) {
    logger.warn('Socket emit failed', { event, message: err.message });
  }
}

function adminRooms(departmentId) {
  return [ROOMS.department(departmentId)];
}

export function publishQueueUpdate(departmentId, adminPayload, publicPayload) {
  for (const room of adminRooms(departmentId)) emit(room, 'queue:updated', adminPayload);
  if (publicPayload) emit(ROOMS.PUBLIC, 'queue:updated', publicPayload);
}

export function publishQueueCalled(departmentId, adminPayload, publicPayload, patientId = null) {
  for (const room of adminRooms(departmentId)) emit(room, 'queue:called', adminPayload);
  if (publicPayload) emit(ROOMS.PUBLIC, 'queue:called', publicPayload);
  if (patientId) emit(ROOMS.patient(patientId), 'patient:token-called', publicPayload);
}

export function publishPriorityChanged(departmentId, payload, patientId = null) {
  for (const room of adminRooms(departmentId)) emit(room, 'queue:priority-changed', payload);
  if (patientId) emit(ROOMS.patient(patientId), 'patient:queue-updated', { departmentId, priorityLevel: payload.priorityLevel });
}

export function publishEntryCompleted(departmentId, adminPayload, publicPayload, patientId = null) {
  for (const room of adminRooms(departmentId)) emit(room, 'queue:entry-completed', adminPayload);
  if (publicPayload) emit(ROOMS.PUBLIC, 'queue:entry-completed', publicPayload);
  if (patientId) emit(ROOMS.patient(patientId), 'patient:token-completed', publicPayload);
}

export function publishTransferred(fromDepartmentId, toDepartmentId, adminPayload, fromPublicPayload, toPublicPayload, patientId = null) {
  for (const room of new Set([...adminRooms(fromDepartmentId), ...adminRooms(toDepartmentId)])) {
    emit(room, 'queue:transferred', adminPayload);
  }
  if (fromPublicPayload) emit(ROOMS.PUBLIC, 'queue:updated', fromPublicPayload);
  if (toPublicPayload) emit(ROOMS.PUBLIC, 'queue:updated', toPublicPayload);
  if (patientId) emit(ROOMS.patient(patientId), 'patient:queue-updated', { fromDepartmentId, toDepartmentId, newTokenId: adminPayload.newTokenId });
}

export function publishAppointmentUpdated(departmentId, payload, patientId = null) {
  if (departmentId) {
    for (const room of adminRooms(departmentId)) emit(room, 'appointment:updated', payload);
  }
  emit(ROOMS.ADMIN, 'appointment:updated', payload);
  if (patientId) emit(ROOMS.patient(patientId), 'patient:appointment-updated', payload);
}

export function publishNotification({ userId = null, role = null, notification }) {
  if (userId) emit(ROOMS.user(userId), 'notification:new', notification);
  else if (role === 'ADMIN') emit(ROOMS.ADMIN, 'notification:new', notification);
  else if (role === 'PATIENT') emit(ROOMS.PUBLIC, 'notification:broadcast', notification);
}

export function publishEngineStatus(state, detail = {}) {
  const payload = { state, at: new Date().toISOString(), ...detail };
  emit(ROOMS.ADMIN, 'engine:status', payload);
}
