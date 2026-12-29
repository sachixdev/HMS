// Routes: /api/visits
import { Router } from 'express';
import * as visitController from '../controllers/visit.controller.js';
import { requireAuth, requireRole, STAFF_ROLES } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { intParam, visitRules } from '../validators/index.js';

const router = Router();
const allStaff = requireRole(...STAFF_ROLES);

router.use(requireAuth);

router.get('/', allStaff, visitRules.list, validate, visitController.list);
router.post('/', requireRole('ADMIN', 'RECEPTIONIST'), visitRules.create, validate, visitController.create);
router.get('/:id', allStaff, intParam('id', 'visit id'), validate, visitController.getOne);
router.post('/:id/close', requireRole('ADMIN', 'DOCTOR', 'NURSE'), intParam('id', 'visit id'), validate, visitController.close);

export default router;
