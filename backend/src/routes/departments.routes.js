// Routes: /api/departments
import { Router } from 'express';
import * as departmentController from '../controllers/department.controller.js';
import { requireAuth, requireRole, STAFF_ROLES } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { intParam, departmentRules } from '../validators/index.js';

const router = Router();

router.use(requireAuth);

router.get('/', requireRole(...STAFF_ROLES), departmentController.list);
router.get('/:id', requireRole(...STAFF_ROLES), intParam('id', 'department id', 65535), validate, departmentController.getOne);
router.post('/', requireRole('ADMIN'), departmentRules.create, validate, departmentController.create);
router.patch('/:id', requireRole('ADMIN'), intParam('id', 'department id', 65535), departmentRules.update, validate, departmentController.update);

export default router;
