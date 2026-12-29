// Routes: /api/patients
import { Router } from 'express';
import * as patientController from '../controllers/patient.controller.js';
import { requireAuth, requireRole, STAFF_ROLES } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { intParam, patientRules } from '../validators/index.js';

const router = Router();
const allStaff = requireRole(...STAFF_ROLES);

router.use(requireAuth);

router.get('/', allStaff, patientRules.list, validate, patientController.list);
router.post('/', requireRole('ADMIN', 'RECEPTIONIST'), patientRules.create, validate, patientController.create);
router.get('/:id', allStaff, intParam('id', 'patient id'), validate, patientController.getOne);
router.patch('/:id', requireRole('ADMIN', 'RECEPTIONIST'), intParam('id', 'patient id'), patientRules.update, validate, patientController.update);
router.get('/:id/visits', allStaff, intParam('id', 'patient id'), patientRules.history, validate, patientController.visits);
router.get('/:id/appointments', allStaff, intParam('id', 'patient id'), patientRules.history, validate, patientController.appointments);

export default router;
