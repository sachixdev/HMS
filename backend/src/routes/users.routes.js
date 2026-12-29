// Routes: /api/users and /api/audit-logs (ADMIN only)
import { Router } from 'express';
import * as userController from '../controllers/user.controller.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { intParam, userRules, auditRules } from '../validators/index.js';

const usersRouter = Router();
usersRouter.use(requireAuth, requireRole('ADMIN'));
usersRouter.get('/', userRules.list, validate, userController.listUsers);
usersRouter.post('/', userRules.create, validate, userController.createUser);
usersRouter.patch('/:id', intParam('id', 'user id'), userRules.update, validate, userController.updateUser);
usersRouter.post('/:id/reset-password', intParam('id', 'user id'), userRules.resetPassword, validate, userController.resetPassword);

const auditRouter = Router();
auditRouter.use(requireAuth, requireRole('ADMIN'));
auditRouter.get('/', auditRules.list, validate, userController.listAuditLogs);

export { usersRouter, auditRouter };
