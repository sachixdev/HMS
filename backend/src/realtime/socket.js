// Socket.IO real-time layer authenticated via MySQL-backed HttpOnly session cookie.
//
// Rooms:
//   - public:display      -> sanitised public token data (no patient names/details)
//   - patient:<patientId> -> own token, queue position, appointment & notification events
//   - admin / staff       -> administrative events and notifications
//   - department:<id>     -> live department queue events (ADMIN only)
import { Server } from 'socket.io';
import { env } from '../config/env.js';
import { logger } from '../utils/logger.js';
import * as sessionService from '../services/session.service.js';
import { listIds as listDepartmentIds } from '../repositories/department.repo.js';

export const ROOMS = Object.freeze({
  PUBLIC: 'public:display',
  ADMIN: 'admin:dashboard',
  STAFF: 'staff',
  department: (id) => `department:${Number(id)}`,
  patient: (patientId) => `patient:${Number(patientId)}`,
  user: (userId) => `user:${Number(userId)}`,
});

let io = null;

export function initRealtime(httpServer) {
  io = new Server(httpServer, {
    serveClient: true,
    cors: env.corsOrigins.length > 0 ? { origin: env.corsOrigins, credentials: true } : undefined,
  });

  io.use(async (socket, next) => {
    if (socket.handshake.auth?.publicDisplay === true) {
      socket.data.publicDisplay = true;
      return next();
    }
    try {
      const sid = sessionService.getSessionIdFromHeader(socket.handshake.headers?.cookie);
      if (sid) {
        const session = await sessionService.resolveSession(sid);
        if (session?.user) {
          socket.data.user = {
            id: Number(session.user.id),
            role: session.user.role,
            patientId: session.user.patientId ?? null,
          };
        }
      }
    } catch (err) {
      logger.warn('Socket handshake session lookup failed; treating as public', { message: err.message });
    }
    return next();
  });

  io.on('connection', async (socket) => {
    const user = socket.data.user;
    socket.join(ROOMS.PUBLIC);

    if (!user || socket.data.publicDisplay) {
      return;
    }

    socket.join(ROOMS.user(user.id));

    if (user.role === 'PATIENT') {
      if (user.patientId) socket.join(ROOMS.patient(user.patientId));
      return;
    }

    if (user.role === 'ADMIN') {
      socket.join(ROOMS.ADMIN);
      socket.join(ROOMS.STAFF);
      try {
        const ids = await listDepartmentIds();
        for (const departmentId of ids) socket.join(ROOMS.department(departmentId));
      } catch (err) {
        logger.warn('Could not join department rooms for admin socket', { message: err.message });
      }

      socket.on('join:department', (payload, ack) => {
        const reply = typeof ack === 'function' ? ack : () => {};
        const departmentId = Number(payload?.departmentId);
        if (!Number.isInteger(departmentId) || departmentId < 1) return reply({ ok: false, error: 'INVALID_DEPARTMENT' });
        socket.join(ROOMS.department(departmentId));
        return reply({ ok: true, room: ROOMS.department(departmentId) });
      });

      socket.on('leave:department', (payload, ack) => {
        const reply = typeof ack === 'function' ? ack : () => {};
        const departmentId = Number(payload?.departmentId);
        if (!Number.isInteger(departmentId) || departmentId < 1) return reply({ ok: false, error: 'INVALID_DEPARTMENT' });
        socket.leave(ROOMS.department(departmentId));
        return reply({ ok: true });
      });
    }
  });

  return io;
}

export function getIO() {
  return io;
}

export function closeRealtime() {
  return new Promise((resolve) => {
    if (!io) return resolve();
    try {
      io.close(() => {
        io = null;
        resolve();
      });
    } catch {
      io = null;
      resolve();
    }
  });
}
