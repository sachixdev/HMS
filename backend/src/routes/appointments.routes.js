// Routes: /api/appointments (ADMIN management; patients use /api/patient/appointments)
import { Router } from 'express';
import * as appointmentController from '../controllers/appointment.controller.js';
import { requireAuth, requireAdmin } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { intParam, appointmentRules } from '../validators/index.js';

const router = Router();
router.use(requireAuth, requireAdmin);

router.get('/', appointmentRules.list, validate, appointmentController.list);
router.post('/', appointmentRules.book, validate, appointmentController.book);
router.get('/:id', intParam('id', 'appointment id'), validate, appointmentController.getOne);
router.post('/:id/approve', intParam('id', 'appointment id'), validate, appointmentController.approve);
router.patch('/:id/reschedule', intParam('id', 'appointment id'), appointmentRules.reschedule, validate, appointmentController.reschedule);
router.post('/:id/cancel', intParam('id', 'appointment id'), appointmentRules.cancel, validate, appointmentController.cancel);
router.post('/:id/check-in', intParam('id', 'appointment id'), appointmentRules.checkIn, validate, appointmentController.checkIn);
router.post('/:id/no-show', intParam('id', 'appointment id'), validate, appointmentController.noShow);

export default router;
