// Routes: /api/queue (ADMIN operations; real C++ Max Heap engine)
import { Router } from 'express';
import * as queueController from '../controllers/queue.controller.js';
import { requireAuth, requireAdmin } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { intParam, queueRules } from '../validators/index.js';

const router = Router();
router.use(requireAuth, requireAdmin);

router.get('/consultations', queueController.consultations);
router.get('/emergency', queueController.emergency);
router.get('/entry/:tokenId', queueRules.entryByToken, validate, queueController.entryByToken);
router.get('/:departmentId', intParam('departmentId', 'departmentId', 65535), validate, queueController.view);
router.get('/:departmentId/next', intParam('departmentId', 'departmentId', 65535), validate, queueController.next);

router.post('/check-in', queueRules.checkIn, validate, queueController.checkIn);
router.post('/:departmentId/call-next', intParam('departmentId', 'departmentId', 65535), queueRules.callNext, validate, queueController.callNext);
router.patch('/entries/:id/priority', intParam('id', 'queue entry id'), queueRules.priority, validate, queueController.updatePriority);
router.post('/entries/:id/start-consultation', intParam('id', 'queue entry id'), validate, queueController.startConsultation);
router.post('/entries/:id/complete', intParam('id', 'queue entry id'), queueRules.complete, validate, queueController.complete);
router.post('/entries/:id/requeue', intParam('id', 'queue entry id'), validate, queueController.requeue);
router.post('/entries/:id/transfer', intParam('id', 'queue entry id'), queueRules.transfer, validate, queueController.transfer);
router.post('/entries/:id/cancel', intParam('id', 'queue entry id'), queueRules.cancel, validate, queueController.cancel);
router.get('/entries/:id/history', intParam('id', 'queue entry id'), validate, queueController.entryHistory);

export default router;
