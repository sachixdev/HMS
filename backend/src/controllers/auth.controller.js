// Controller: authentication endpoints. Bearer tokens are returned in the response body.
import { sendSuccess, sendNoContent } from '../utils/response.js';
import * as authService from '../services/auth.service.js';
import * as authTokenService from '../services/auth-token.service.js';

/** POST /api/auth/login */
export async function login(req, res, next) {
  try {
    const user = await authService.login(req.body.email, req.body.password, { ip: req.ip });
    const accessToken = await authTokenService.issue(user.id);
    sendSuccess(res, { data: { user, accessToken } });
  } catch (err) {
    next(err);
  }
}

/** POST /api/auth/logout */
export async function logout(req, res, next) {
  try {
    const authorization = req.get('authorization') || '';
    const token = req.authToken ?? /^Bearer ([a-f0-9]{64})$/i.exec(authorization)?.[1] ?? null;
    await authService.logout(req.user?.id, { ip: req.ip });
    if (token) await authTokenService.revoke(token);
    sendNoContent(res);
  } catch (err) {
    next(err);
  }
}

/** POST /api/auth/register */
export async function register(req, res, next) {
  try {
    const user = await authService.register(req.body, { ip: req.ip });
    const accessToken = await authTokenService.issue(user.id);
    sendSuccess(res, { status: 201, message: 'Account created successfully.', data: { user, accessToken } });
  } catch (err) {
    next(err);
  }
}

/** GET /api/auth/me */
export async function me(req, res, next) {
  try {
    const user = await authService.getProfile(req.user.id);
    sendSuccess(res, { data: { user } });
  } catch (err) {
    next(err);
  }
}
