// Controller: staff account administration (ADMIN) and audit log viewer.
import { sendSuccess, sendCreated } from '../utils/response.js';
import * as userService from '../services/user.service.js';
import * as auditService from '../services/audit.service.js';

export async function listUsers(req, res, next) {
  try {
    const { items, meta } = await userService.listUsers(req.query);
    sendSuccess(res, { data: { users: items }, meta });
  } catch (err) {
    next(err);
  }
}

export async function createUser(req, res, next) {
  try {
    const user = await userService.createUser(req.body, req.user, { ip: req.ip });
    sendCreated(res, { user }, 'Staff account created.');
  } catch (err) {
    next(err);
  }
}

export async function updateUser(req, res, next) {
  try {
    const user = await userService.updateUser(req.params.id, req.body, req.user, { ip: req.ip });
    sendSuccess(res, { data: { user }, message: 'Staff account updated.' });
  } catch (err) {
    next(err);
  }
}

export async function resetPassword(req, res, next) {
  try {
    const result = await userService.resetPassword(req.params.id, req.body, req.user, { ip: req.ip });
    sendSuccess(res, { data: result, message: 'Password reset.' });
  } catch (err) {
    next(err);
  }
}

export async function listAuditLogs(req, res, next) {
  try {
    const { items, meta } = await auditService.listAuditLogs(req.query);
    sendSuccess(res, { data: { logs: items }, meta });
  } catch (err) {
    next(err);
  }
}
