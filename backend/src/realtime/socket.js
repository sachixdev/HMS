// Socket.IO real-time layer.
//
// Authentication: bearer tokens are resolved from the Socket.IO handshake auth
// payload. Unauthenticated
// sockets may only join the public display room and receive sanitised token data.
// Authenticated staff sockets join the `staff` room and the staff-only
// `department:<id>` rooms. Admin dashboards also join `admin:dashboard`.
import { Server } from 'socket.io';
import { env } from '../config/env.js';
import { logger } from '../utils/logger.js';
import * as authTokenService from '../services/auth-token.service.js';
import { listIds as listDepartmentIds } from '../repositories/department.repo.js';
import { STAFF_ROLES } from '../middleware/auth.js';

export const ROOMS = Object.freeze({
  PUBLIC: 'public:display',
  STAFF: 'staff',
  ADMIN: 'admin:dashboard',
  department: (id) => `department:${Number(id)}`,
});

let io = null;

/** Attach Socket.IO to the HTTP server. Call once at startup. */
export function initRealtime(httpServer) {
  io = new Server(httpServer, {
    // The browser client is served locally at /socket.io/socket.io.js (no CDN).
    serveClient: true,
    cookie: false,
    cors: env.corsOrigins.length > 0 ? { origin: env.corsOrigins } : undefined,
  });

  // Resolve the user (if any) before the connection is accepted.
  // Clients that explicitly request the public display board always stay in the
  // sanitised `public:display` room, even if a staff token is present in the browser.
  io.use(async (socket, next) => {
    if (socket.handshake.auth?.publicDisplay === true) {
      socket.data.publicDisplay = true;
      return next();
    }
    try {
      const user = await authTokenService.resolve(socket.handshake.auth?.accessToken);
      if (user && STAFF_ROLES.includes(user.role)) {
        socket.data.user = { id: Number(user.id), role: user.role };
      }
    } catch (err) {
      logger.warn('Socket handshake auth lookup failed; treating socket as public', { message: err.message });
    }
    return next();
  });

  io.on('connection', async (socket) => {
    const user = socket.data.user;

    if (!user || socket.data.publicDisplay) {
      // Public token display: sanitised data only.
      socket.join(ROOMS.PUBLIC);
      return;
    }

    socket.join(ROOMS.STAFF);
    if (user.role === 'ADMIN') socket.join(ROOMS.ADMIN);

    // Staff may observe every departmental room (live dashboards).
    try {
      const ids = await listDepartmentIds();
      for (const departmentId of ids) socket.join(ROOMS.department(departmentId));
    } catch (err) {
      logger.warn('Could not join department rooms for socket', { message: err.message });
    }

    // Join a newly created department room on demand (staff only).
    socket.on('join:department', (payload, ack) => {
      const reply = typeof ack === 'function' ? ack : () => {};
      if (!socket.data.user) return reply({ ok: false, error: 'UNAUTHORIZED' });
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
  });

  return io;
}

/** The Socket.IO server instance, or null when real-time is not attached (tests, scripts). */
export function getIO() {
  return io;
}

/** Close Socket.IO during graceful shutdown. */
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
