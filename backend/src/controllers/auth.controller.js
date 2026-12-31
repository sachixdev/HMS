// Controller: authentication, CSRF token, MySQL session cookie rotation,
// patient self-registration, profile, password change & notification preferences.
import { sendSuccess, sendNoContent } from '../utils/response.js';
import { ROLE_HOME } from '../middleware/auth.js';
import * as authService from '../services/auth.service.js';
import * as sessionService from '../services/session.service.js';

/** GET /api/auth/csrf */
export async function csrf(req, res, next) {
  try {
    const session = await sessionService.ensureCsrfSession(req, res);
    sendSuccess(res, { data: { csrfToken: session.csrfToken } });
  } catch (err) {
    next(err);
  }
}

/** POST /api/auth/login */
export async function login(req, res, next) {
  try {
    const user = await authService.login(req.body.email, req.body.password, { ip: req.ip });
    const oldSid = sessionService.getSessionIdFromRequest(req);
    const session = await sessionService.rotateSession(oldSid, user.id);
    sessionService.setSessionCookie(res, session.sid);
    sendSuccess(res, {
      data: {
        user,
        csrfToken: session.csrfToken,
        redirectTo: ROLE_HOME[user.role] || '/patient/dashboard.html',
      },
    });
  } catch (err) {
    next(err);
  }
}

/** POST /api/auth/register — creates PATIENT accounts exclusively. */
export async function register(req, res, next) {
  try {
    const user = await authService.registerPatient(req.body, { ip: req.ip });
    const oldSid = sessionService.getSessionIdFromRequest(req);
    const session = await sessionService.rotateSession(oldSid, user.id);
    sessionService.setSessionCookie(res, session.sid);
    sendSuccess(res, {
      status: 201,
      message: 'Patient account created successfully.',
      data: {
        user,
        csrfToken: session.csrfToken,
        redirectTo: ROLE_HOME.PATIENT,
      },
    });
  } catch (err) {
    next(err);
  }
}

/** POST /api/auth/logout */
export async function logout(req, res, next) {
  try {
    const sid = sessionService.getSessionIdFromRequest(req);
    await authService.logout(req.user?.id, { ip: req.ip });
    if (sid) await sessionService.destroySession(sid);
    sessionService.clearSessionCookie(res);
    sendNoContent(res);
  } catch (err) {
    next(err);
  }
}

/** GET /api/auth/me */
export async function me(req, res, next) {
  try {
    const user = await authService.getProfile(req.user.id);
    sendSuccess(res, {
      data: {
        user,
        csrfToken: req.session?.csrfToken ?? null,
        redirectTo: ROLE_HOME[user.role] || '/patient/dashboard.html',
      },
    });
  } catch (err) {
    next(err);
  }
}

/** PATCH /api/auth/profile */
export async function updateProfile(req, res, next) {
  try {
    const user = await authService.updateOwnProfile(req.user.id, req.body, { ip: req.ip });
    sendSuccess(res, { data: { user }, message: 'Profile updated.' });
  } catch (err) {
    next(err);
  }
}

/** POST /api/auth/change-password */
export async function changePassword(req, res, next) {
  try {
    await authService.changePassword(req.user.id, req.body.currentPassword, req.body.newPassword, { ip: req.ip });
    // Issue a fresh session so the user stays signed in on this browser while all others end.
    const oldSid = sessionService.getSessionIdFromRequest(req);
    const session = await sessionService.rotateSession(oldSid, req.user.id);
    sessionService.setSessionCookie(res, session.sid);
    sendSuccess(res, { data: { changed: true, csrfToken: session.csrfToken }, message: 'Password updated successfully.' });
  } catch (err) {
    next(err);
  }
}

/** PATCH /api/auth/preferences */
export async function updatePreferences(req, res, next) {
  try {
    const data = await authService.updateNotificationPrefs(req.user.id, req.body);
    sendSuccess(res, { data, message: 'Preferences saved.' });
  } catch (err) {
    next(err);
  }
}
