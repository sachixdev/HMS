// Routes: /api/appointments
import { Router } from 'express';
import * as appointmentController from '../controllers/appointment.controller.js';
import { requireAuth, requireRole, STAFF_ROLES } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { intParam, appointmentRules } from '../validators/index.js';

const router = Router();
const allStaff = requireRole(...STAFF_ROLES);

router.use(requireAuth);

router.get('/', allStaff, appointmentRules.list, validate, appointmentController.list);
router.post('/', requireRole('ADMIN', 'RECEPTIONIST'), appointmentRules.book, validate, appointmentController.book);
router.get('/:id', allStaff, intParam('id', 'appointment id'), validate, appointmentController.getOne);
router.patch('/:id/reschedule', requireRole('ADMIN', 'RECEPTIONIST'), intParam('id', 'appointment id'), appointmentRules.reschedule, validate, appointmentController.reschedule);
router.post('/:id/cancel', requireRole('ADMIN', 'RECEPTIONIST', 'DOCTOR'), intParam('id', 'appointment id'), appointmentRules.cancel, validate, appointmentController.cancel);
router.post('/:id/check-in', requireRole('ADMIN', 'RECEPTIONIST'), intParam('id', 'appointment id'), appointmentRules.checkIn, validate, appointmentController.checkIn);
router.post('/:id/no-show', requireRole('ADMIN', 'RECEPTIONIST', 'DOCTOR'), intParam('id', 'appointment id'), validate, appointmentController.noShow);

export default router;
