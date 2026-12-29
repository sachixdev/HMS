// Routes: /api/public - unauthenticated, rate-limited, sanitised token display.
import { Router } from 'express';
import * as publicController from '../controllers/public.controller.js';
import { publicRateLimiter } from '../middleware/rateLimit.js';

const router = Router();

router.use(publicRateLimiter);
router.get('/display', publicController.display);
router.get('/departments', publicController.departments);
router.get('/departments/:code', publicController.department);

export default router;
