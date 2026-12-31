// Routes: /api/settings (ADMIN edit; public subset readable by signed-in users)
import { Router } from 'express';
import * as settingsController from '../controllers/settings.controller.js';
import { requireAuth, requireAdmin } from '../middleware/auth.js';

const router = Router();
router.use(requireAuth);

router.get('/', settingsController.list);
router.put('/', requireAdmin, settingsController.update);
router.patch('/', requireAdmin, settingsController.update);

export default router;
