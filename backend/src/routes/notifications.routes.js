// Routes: /api/notifications (own inbox for ADMIN/PATIENT + ADMIN broadcasts)
import { Router } from 'express';
import { body } from 'express-validator';
import * as notificationController from '../controllers/notification.controller.js';
import { requireAuth, requireAdmin } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { intParam } from '../validators/index.js';

const router = Router();
router.use(requireAuth);

router.get('/', notificationController.listMine);
router.get('/all', requireAdmin, notificationController.listAll);
router.post(
  '/',
  requireAdmin,
  [
    body('title').isString().bail().trim().isLength({ min: 2, max: 120 }).withMessage('Title must be 2 to 120 characters.'),
    body('message').isString().bail().trim().isLength({ min: 2, max: 500 }).withMessage('Message must be 2 to 500 characters.'),
    body('type').optional().isIn(['INFO', 'SUCCESS', 'WARNING', 'CRITICAL']).withMessage('Invalid notification type.'),
    body('targetRole').optional({ values: 'falsy' }).isIn(['ADMIN', 'PATIENT']),
    body('targetUserId').optional({ values: 'falsy' }).isInt({ min: 1 }).toInt(),
    body('link').optional({ values: 'falsy' }).isString().bail().trim().isLength({ max: 255 }),
  ],
  validate,
  notificationController.create
);
router.post('/read-all', notificationController.markAllRead);
router.patch('/:id/read', intParam('id', 'notification id'), validate, notificationController.markRead);
router.delete('/:id', intParam('id', 'notification id'), validate, notificationController.remove);

export default router;
