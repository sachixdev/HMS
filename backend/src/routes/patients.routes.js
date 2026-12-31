// Routes: /api/patients (ADMIN only; patients use /api/patient/*)
import { Router } from 'express';
import * as patientController from '../controllers/patient.controller.js';
import { requireAuth, requireAdmin } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { intParam, patientRules } from '../validators/index.js';

const router = Router();
router.use(requireAuth, requireAdmin);

router.get('/', patientRules.list, validate, patientController.list);
router.post('/', patientRules.create, validate, patientController.create);
router.get('/:id', intParam('id', 'patient id'), validate, patientController.getOne);
router.patch('/:id', intParam('id', 'patient id'), patientRules.update, validate, patientController.update);
router.get('/:id/visits', intParam('id', 'patient id'), patientRules.history, validate, patientController.visits);
router.get('/:id/appointments', intParam('id', 'patient id'), patientRules.history, validate, patientController.appointments);

export default router;
