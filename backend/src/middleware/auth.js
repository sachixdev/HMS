// Authentication and role-based access control middleware.
// Permissions are enforced here on the server for every protected route.
import { ApiError } from '../utils/ApiError.js';
import * as authTokenService from '../services/auth-token.service.js';

export const STAFF_ROLES = Object.freeze(['ADMIN', 'RECEPTIONIST', 'DOCTOR', 'NURSE']);
export const ALL_ROLES = Object.freeze([...STAFF_ROLES, 'PATIENT']);
export const CLINICAL_ROLES = Object.freeze(['DOCTOR', 'NURSE']);

function getBearerToken(req) {
  const authorization = req.get('authorization') || '';
  return /^Bearer ([a-f0-9]{64})$/i.exec(authorization)?.[1] ?? null;
}

function setRequestUser(req, user) {
  req.user = {
    id: Number(user.id),
    fullName: user.full_name,
    email: user.email,
    phone: user.phone ?? null,
    role: user.role,
    roleId: Number(user.role_id),
    isActive: true,
    doctorId: user.doctor_id != null ? Number(user.doctor_id) : null,
    departmentId: user.doctor_department_id != null ? Number(user.doctor_department_id) : null,
  };
}

/** Require a logged-in, active user. Loads the fresh user record into req.user. */
export async function requireAuth(req, res, next) {
  try {
    const token = getBearerToken(req);
    if (!token) throw ApiError.unauthorized('Authentication required.');
    const user = await authTokenService.resolve(token);
    if (!user) throw ApiError.unauthorized('Your access token is invalid or expired. Please log in again.');
    req.authToken = token;
    setRequestUser(req, user);
    next();
  } catch (err) {
    next(err);
  }
}

/** Require one of the listed roles. */
export function requireRole(...roles) {
  return (req, res, next) => {
    if (!req.user) return next(ApiError.unauthorized('Authentication required.'));
    if (!roles.includes(req.user.role)) return next(ApiError.forbidden());
    return next();
  };
}

/** Require clinical staff (DOCTOR or NURSE). */
export function requireClinical(message = 'Only authorised clinical staff can perform this action.') {
  return (req, res, next) => {
    if (!req.user) return next(ApiError.unauthorized('Authentication required.'));
    if (!CLINICAL_ROLES.includes(req.user.role)) return next(ApiError.forbidden(message));
    return next();
  };
}

/** Attach the current user when a valid bearer token is provided, but never reject. */
export async function optionalAuth(req, res, next) {
  try {
    const token = getBearerToken(req);
    if (token) {
      const user = await authTokenService.resolve(token);
      if (user) {
        req.authToken = token;
        setRequestUser(req, user);
      }
    }
    next();
  } catch (err) {
    next(err);
  }
}
