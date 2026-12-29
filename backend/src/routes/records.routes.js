// Routes: /api/records - medical records, restricted to authorised clinical staff.
import { Router } from 'express';
import * as recordController from '../controllers/record.controller.js';
import { requireAuth, requireClinical } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { intParam, recordRules } from '../validators/index.js';

const router = Router();
const clinicalOnly = requireClinical('Medical records are restricted to authorised clinical staff.');

router.use(requireAuth, clinicalOnly);

router.get('/', recordRules.list, validate, recordController.list);
router.post('/', recordRules.create, validate, recordController.create);
router.get('/:id', intParam('id', 'record id'), validate, recordController.getOne);
router.patch('/:id', intParam('id', 'record id'), recordRules.update, validate, recordController.update);

export default router;
