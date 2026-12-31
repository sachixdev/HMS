// Authentication, CSRF protection, and two-role RBAC middleware (ADMIN & PATIENT).
// Every role decision comes exclusively from the MySQL-backed session user.
import { ApiError } from '../utils/ApiError.js';
import * as sessionService from '../services/session.service.js';

export const ALLOWED_ROLES = Object.freeze(['ADMIN', 'PATIENT']);
export const STAFF_ROLES = Object.freeze(['ADMIN']);
export const ADMIN_ONLY = Object.freeze(['ADMIN']);

export const ROLE_HOME = Object.freeze({
  ADMIN: '/admin/dashboard.html',
  PATIENT: '/patient/dashboard.html',
});

/** Attach req.session and req.user when a valid MySQL session cookie is present. */
export async function attachSession(req, res, next) {
  try {
    const sid = sessionService.getSessionIdFromRequest(req);
    if (sid) {
      const session = await sessionService.resolveSession(sid);
      if (session) {
        req.session = session;
        if (session.user) req.user = session.user;
      }
    }
    next();
  } catch (err) {
    next(err);
  }
}

/** Require an authenticated ADMIN or PATIENT session. */
export async function requireAuth(req, res, next) {
  try {
    if (!req.session) {
      const sid = sessionService.getSessionIdFromRequest(req);
      if (sid) {
        const session = await sessionService.resolveSession(sid);
        if (session) {
          req.session = session;
          if (session.user) req.user = session.user;
        }
      }
    }
    if (!req.user) {
      throw ApiError.unauthorized('Authentication required. Please log in.');
    }
    if (!ALLOWED_ROLES.includes(req.user.role)) {
      throw ApiError.forbidden('Your account role is no longer supported.');
    }
    next();
  } catch (err) {
    next(err);
  }
}

/** Require one of the listed roles. */
export function requireRole(...roles) {
  return (req, res, next) => {
    if (!req.user) return next(ApiError.unauthorized('Authentication required.'));
    if (!roles.includes(req.user.role)) {
      return next(ApiError.forbidden('You do not have permission to access this resource.'));
    }
    return next();
  };
}

export const requireAdmin = requireRole('ADMIN');
export const requirePatient = (req, res, next) => {
  if (!req.user) return next(ApiError.unauthorized('Authentication required.'));
  if (req.user.role !== 'PATIENT') {
    return next(ApiError.forbidden('This resource is restricted to patient accounts.'));
  }
  if (!req.user.patientId) {
    return next(ApiError.forbidden('No patient profile is linked to this account.'));
  }
  return next();
};

/** Optional authentication (never rejects). */
export const optionalAuth = attachSession;

/** Enforce synchronizer CSRF token on all state-changing API requests. */
export function requireCsrf(req, res, next) {
  const safeMethods = ['GET', 'HEAD', 'OPTIONS'];
  if (safeMethods.includes(req.method)) return next();

  const headerToken = req.get('x-csrf-token');
  const expectedToken = req.session?.csrfToken;
  if (!headerToken || !expectedToken || !sessionService.timingSafeTokenEqual(headerToken, expectedToken)) {
    return next(new ApiError(403, 'CSRF_INVALID', 'Invalid or missing CSRF token. Refresh the page and try again.'));
  }
  return next();
}

/** Protect dedicated HTML portal directories (/admin/* and /patient/*) server-side. */
export function requirePageRole(expectedRole) {
  return async (req, res, next) => {
    try {
      const sid = sessionService.getSessionIdFromRequest(req);
      const session = sid ? await sessionService.resolveSession(sid) : null;
      if (!session?.user) {
        const nextUrl = encodeURIComponent(req.originalUrl || ROLE_HOME[expectedRole] || '/');
        return res.redirect(302, `/login.html?next=${nextUrl}`);
      }
      if (session.user.role !== expectedRole) {
        const target = ROLE_HOME[session.user.role] || '/login.html';
        return res.redirect(302, target);
      }
      req.session = session;
      req.user = session.user;
      return next();
    } catch (err) {
      return next(err);
    }
  };
}
