// Routes: /api/auth
import { Router } from 'express';
import * as authController from '../controllers/auth.controller.js';
import { optionalAuth, requireAuth } from '../middleware/auth.js';
import { loginRateLimiter, registerRateLimiter } from '../middleware/rateLimit.js';
import { authRules } from '../validators/index.js';
import { validate } from '../middleware/validate.js';

const router = Router();

router.get('/csrf', authController.csrf);
router.post('/login', loginRateLimiter, authRules.login, validate, authController.login);
router.post('/register', registerRateLimiter, authRules.register, validate, authController.register);
router.post('/logout', optionalAuth, authController.logout);
router.get('/me', requireAuth, authController.me);
router.patch('/profile', requireAuth, authRules.profile, validate, authController.updateProfile);
router.post('/change-password', requireAuth, authRules.changePassword, validate, authController.changePassword);
router.patch('/preferences', requireAuth, authRules.preferences, validate, authController.updatePreferences);

export default router;
