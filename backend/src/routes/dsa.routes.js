// Routes: /api/dsa - protected DSA visualiser endpoints (real C++ engine data).
import { Router } from 'express';
import * as dsaController from '../controllers/dsa.controller.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { intParam } from '../validators/index.js';

const router = Router();

router.use(requireAuth, requireRole('ADMIN', 'DOCTOR', 'NURSE'));

router.get('/status', dsaController.status);
router.get('/stats', dsaController.stats);
router.get('/traces', dsaController.traces);
router.get('/traces/:traceId', dsaController.trace);
// Isolated demo heap for the Priority Queue Lab (separate C++ engine process).
router.get('/demo-heap', dsaController.demoView);
router.post('/demo-heap/entries', dsaController.demoInsert);
router.post('/demo-heap/extract', dsaController.demoExtract);
router.patch('/demo-heap/entries/:queueEntryId/priority', dsaController.demoPriority);
router.delete('/demo-heap/entries/:queueEntryId', dsaController.demoRemove);
router.post('/demo-heap/reset', dsaController.demoReset);

router.get('/departments/:departmentId/heap', intParam('departmentId', 'departmentId', 65535), validate, dsaController.heap);
router.get('/departments/:departmentId/tree', intParam('departmentId', 'departmentId', 65535), validate, dsaController.tree);
router.get('/departments/:departmentId/ordered', intParam('departmentId', 'departmentId', 65535), validate, dsaController.ordered);

export default router;
