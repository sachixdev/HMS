// Routes: /api/departments (ADMIN management; public list lives at /api/public/departments)
import { Router } from 'express';
import * as departmentController from '../controllers/department.controller.js';
import { requireAuth, requireAdmin } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { intParam, departmentRules } from '../validators/index.js';

const router = Router();
router.use(requireAuth, requireAdmin);

router.get('/', departmentController.list);
router.get('/:id', intParam('id', 'department id', 65535), validate, departmentController.getOne);
router.post('/', departmentRules.create, validate, departmentController.create);
router.patch('/:id', intParam('id', 'department id', 65535), departmentRules.update, validate, departmentController.update);

export default router;
