// Routes: /api/queue
// Endpoint paths follow the Phase 3 specification. Scheduling order always comes
// from the C++ engine; no ordering is computed in JavaScript or SQL here.
import { Router } from 'express';
import * as queueController from '../controllers/queue.controller.js';
import { requireAuth, requireRole, requireClinical, STAFF_ROLES } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { intParam, queueRules } from '../validators/index.js';

const router = Router();
const allStaff = requireRole(...STAFF_ROLES);

router.use(requireAuth);

// Live departmental queue, token lookup and non-destructive next patient (from the engine).
router.get('/entry/:tokenId', requireClinical(), queueRules.entryByToken, validate, queueController.entryByToken);
router.get('/:departmentId', allStaff, intParam('departmentId', 'departmentId', 65535), validate, queueController.view);
router.get('/:departmentId/next', allStaff, intParam('departmentId', 'departmentId', 65535), validate, queueController.next);

// Check-in (creates token + heap entry; routine priority is the default).
router.post('/check-in', requireRole('ADMIN', 'RECEPTIONIST', 'DOCTOR', 'NURSE'), queueRules.checkIn, validate, queueController.checkIn);

// Call the next patient (clinical staff only). Does not complete the consultation.
router.post('/:departmentId/call-next', requireClinical(), intParam('departmentId', 'departmentId', 65535), queueRules.callNext, validate, queueController.callNext);

// Entry-level clinical workflow actions.
router.patch(
  '/entries/:id/priority',
  requireClinical('Only authorised clinical staff can change priority.'),
  intParam('id', 'queue entry id'),
  queueRules.priority,
  validate,
  queueController.updatePriority
);
router.post('/entries/:id/start-consultation', requireClinical(), intParam('id', 'queue entry id'), validate, queueController.startConsultation);
router.post('/entries/:id/complete', requireClinical(), intParam('id', 'queue entry id'), queueRules.complete, validate, queueController.complete);
router.post('/entries/:id/requeue', requireClinical(), intParam('id', 'queue entry id'), validate, queueController.requeue);
router.post('/entries/:id/transfer', requireRole('RECEPTIONIST', 'DOCTOR', 'NURSE'), intParam('id', 'queue entry id'), queueRules.transfer, validate, queueController.transfer);
router.post('/entries/:id/cancel', requireRole('RECEPTIONIST', 'DOCTOR', 'NURSE'), intParam('id', 'queue entry id'), queueRules.cancel, validate, queueController.cancel);
router.get('/entries/:id/history', allStaff, intParam('id', 'queue entry id'), validate, queueController.entryHistory);

export default router;
