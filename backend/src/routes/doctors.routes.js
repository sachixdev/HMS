// Routes: /api/doctors
import { Router } from 'express';
import * as doctorController from '../controllers/doctor.controller.js';
import { requireAuth, requireRole, STAFF_ROLES } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { intParam, doctorRules } from '../validators/index.js';

const router = Router();
const allStaff = requireRole(...STAFF_ROLES);

router.use(requireAuth);

router.get('/', allStaff, doctorRules.list, validate, doctorController.list);
router.post('/', requireRole('ADMIN'), doctorRules.create, validate, doctorController.create);
router.get('/:id', allStaff, intParam('id', 'doctor id'), validate, doctorController.getOne);
// ADMIN may edit any field; a DOCTOR may only toggle their own availability (enforced in the service).
router.patch('/:id', requireRole('ADMIN', 'DOCTOR'), intParam('id', 'doctor id'), doctorRules.update, validate, doctorController.update);
router.get('/:id/schedules', allStaff, intParam('id', 'doctor id'), validate, doctorController.getSchedules);
router.put('/:id/schedules', requireRole('ADMIN'), intParam('id', 'doctor id'), doctorRules.schedules, validate, doctorController.putSchedules);
router.get('/:id/slots', requireRole('ADMIN', 'RECEPTIONIST', 'DOCTOR', 'NURSE'), intParam('id', 'doctor id'), doctorRules.slots, validate, doctorController.slots);

export default router;
