// Routes: /api/visits (ADMIN management)
import { Router } from 'express';
import * as visitController from '../controllers/visit.controller.js';
import { requireAuth, requireAdmin } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { intParam, visitRules } from '../validators/index.js';

const router = Router();
router.use(requireAuth, requireAdmin);

router.get('/', visitRules.list, validate, visitController.list);
router.post('/', visitRules.create, validate, visitController.create);
router.get('/:id', intParam('id', 'visit id'), validate, visitController.getOne);
router.post('/:id/close', intParam('id', 'visit id'), validate, visitController.close);

export default router;
