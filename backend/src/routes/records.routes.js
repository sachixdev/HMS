// Routes: /api/records (ADMIN authorized record ops; patients read own released via /api/patient/records)
import { Router } from 'express';
import * as recordController from '../controllers/record.controller.js';
import { requireAuth, requireAdmin } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { intParam, recordRules } from '../validators/index.js';

const router = Router();
router.use(requireAuth, requireAdmin);

router.get('/', recordRules.list, validate, recordController.list);
router.post('/', recordRules.create, validate, recordController.create);
router.get('/:id', intParam('id', 'record id'), validate, recordController.getOne);
router.patch('/:id', intParam('id', 'record id'), recordRules.update, validate, recordController.update);

export default router;
