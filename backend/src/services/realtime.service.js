// Real-time publishing helpers. Events are broadcast only after the database
// transaction has committed and the C++ heap has been synchronised.
//
// Staff payloads contain token and patient display data and go only to staff-only
// rooms. Public payloads are sanitised separately and go to `public:display`.
// When Socket.IO is not attached (unit/integration tests without a listening
// server) every emit is a safe no-op.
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

/** Staff rooms that show one department queue: the department room (admins also watch every department). */
function staffRooms(departmentId) {
  return [ROOMS.department(departmentId)];
}

export function publishQueueUpdate(departmentId, staffPayload, publicPayload) {
  for (const room of staffRooms(departmentId)) emit(room, 'queue:updated', staffPayload);
  if (publicPayload) emit(ROOMS.PUBLIC, 'queue:updated', publicPayload);
}

export function publishQueueCalled(departmentId, staffPayload, publicPayload) {
  for (const room of staffRooms(departmentId)) emit(room, 'queue:called', staffPayload);
  if (publicPayload) emit(ROOMS.PUBLIC, 'queue:called', publicPayload);
}

export function publishPriorityChanged(departmentId, payload) {
  for (const room of staffRooms(departmentId)) emit(room, 'queue:priority-changed', payload);
}

export function publishEntryCompleted(departmentId, staffPayload, publicPayload) {
  for (const room of staffRooms(departmentId)) emit(room, 'queue:entry-completed', staffPayload);
  if (publicPayload) emit(ROOMS.PUBLIC, 'queue:entry-completed', publicPayload);
}

export function publishTransferred(fromDepartmentId, toDepartmentId, staffPayload, fromPublicPayload, toPublicPayload) {
  for (const room of new Set([...staffRooms(fromDepartmentId), ...staffRooms(toDepartmentId)])) {
    emit(room, 'queue:transferred', staffPayload);
  }
  if (fromPublicPayload) emit(ROOMS.PUBLIC, 'queue:updated', fromPublicPayload);
  if (toPublicPayload) emit(ROOMS.PUBLIC, 'queue:updated', toPublicPayload);
}

export function publishAppointmentUpdated(departmentId, payload) {
  for (const room of staffRooms(departmentId)) emit(room, 'appointment:updated', payload);
  emit(ROOMS.STAFF, 'appointment:updated', payload);
  emit(ROOMS.ADMIN, 'appointment:updated', payload);
}

export function publishEngineStatus(state, detail = {}) {
  const payload = { state, at: new Date().toISOString(), ...detail };
  emit(ROOMS.STAFF, 'engine:status', payload);
  emit(ROOMS.ADMIN, 'engine:status', payload);
}
