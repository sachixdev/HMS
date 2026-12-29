// Routes: /api/auth
import { Router } from 'express';
import * as authController from '../controllers/auth.controller.js';
import { optionalAuth, requireAuth } from '../middleware/auth.js';
import { loginRateLimiter, registerRateLimiter } from '../middleware/rateLimit.js';
import { authRules } from '../validators/index.js';
import { validate } from '../middleware/validate.js';

const router = Router();

router.post('/login', loginRateLimiter, authRules.login, validate, authController.login);
router.post('/register', registerRateLimiter, authRules.register, validate, authController.register);
router.post('/logout', optionalAuth, authController.logout);
router.get('/me', requireAuth, authController.me);

export default router;
