// Routes: /api/patient - strictly ownership-scoped PATIENT self-service portal.
import { Router } from 'express';
import { body } from 'express-validator';
import * as portalController from '../controllers/patient-portal.controller.js';
import { requireAuth, requirePatient } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { intParam, appointmentRules, doctorRules } from '../validators/index.js';

const router = Router();
router.use(requireAuth, requirePatient);

router.get('/dashboard', portalController.dashboard);
router.get('/appointments', portalController.listAppointments);
router.post(
  '/appointments',
  [
    body('doctorId').isInt({ min: 1 }).withMessage('Please select a valid doctor.').toInt(),
    body('date').isString().matches(/^\d{4}-\d{2}-\d{2}$/).withMessage('date must use YYYY-MM-DD.'),
    body('time').isString().matches(/^([01]\d|2[0-3]):[0-5]\d$/).withMessage('time must use 24-hour HH:MM.'),
    body('reason').optional({ values: 'falsy' }).isString().bail().trim().isLength({ max: 255 }),
  ],
  validate,
  portalController.bookAppointment
);
router.patch('/appointments/:id/reschedule', intParam('id', 'appointment id'), appointmentRules.reschedule, validate, portalController.rescheduleAppointment);
router.post('/appointments/:id/cancel', intParam('id', 'appointment id'), appointmentRules.cancel, validate, portalController.cancelAppointment);
router.get('/token', portalController.myQueue);
router.get('/live-queue', portalController.myQueue);
router.get('/doctors', portalController.listDoctors);
router.get('/doctors/:id/slots', intParam('id', 'doctor id'), doctorRules.slots, validate, portalController.doctorSlots);
router.get('/departments', portalController.listDepartments);
router.get('/visits', portalController.listVisits);
router.get('/records', portalController.listRecords);
router.get('/records/:id', intParam('id', 'record id'), validate, portalController.getRecord);
router.get('/profile', portalController.getProfile);
router.patch(
  '/profile',
  [
    body('fullName').optional().isString().bail().trim().isLength({ min: 2, max: 120 }),
    body('phone').optional().isString().bail().trim().matches(/^\+?[0-9][0-9\-\s]{6,19}$/),
    body('address').optional({ nullable: true }).isString().bail().trim().isLength({ max: 255 }),
    body('emergencyContactName').optional({ nullable: true }).isString().bail().trim().isLength({ max: 100 }),
    body('emergencyContactPhone').optional({ values: 'falsy', nullable: true }).isString().bail().trim().matches(/^\+?[0-9][0-9\-\s]{6,19}$/),
  ],
  validate,
  portalController.updateProfile
);

export default router;
