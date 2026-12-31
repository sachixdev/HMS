// Routes: /api/doctors (ADMIN management; doctors have no login accounts)
import { Router } from 'express';
import * as doctorController from '../controllers/doctor.controller.js';
import { requireAuth, requireAdmin } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { intParam, doctorRules } from '../validators/index.js';

const router = Router();
router.use(requireAuth, requireAdmin);

router.get('/', doctorRules.list, validate, doctorController.list);
router.post('/', doctorRules.create, validate, doctorController.create);
router.get('/:id', intParam('id', 'doctor id'), validate, doctorController.getOne);
router.patch('/:id', intParam('id', 'doctor id'), doctorRules.update, validate, doctorController.update);
router.get('/:id/schedules', intParam('id', 'doctor id'), validate, doctorController.getSchedules);
router.put('/:id/schedules', intParam('id', 'doctor id'), doctorRules.schedules, validate, doctorController.putSchedules);
router.get('/:id/slots', intParam('id', 'doctor id'), doctorRules.slots, validate, doctorController.slots);

export default router;
