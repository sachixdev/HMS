// Routes: /api/analytics and /api/reports (ADMIN only)
import { Router } from 'express';
import * as analyticsController from '../controllers/analytics.controller.js';
import { requireAuth, requireAdmin } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { analyticsRules, reportRules } from '../validators/index.js';

const analyticsRouter = Router();
analyticsRouter.use(requireAuth, requireAdmin);
analyticsRouter.get('/overview', analyticsController.overview);
analyticsRouter.get('/priority-distribution', analyticsRules.range, validate, analyticsController.priorityDistribution);
analyticsRouter.get('/department-workload', analyticsRules.range, validate, analyticsController.departmentWorkload);
analyticsRouter.get('/appointment-trends', analyticsRules.trends, validate, analyticsController.appointmentTrends);
analyticsRouter.get('/doctor-workload', analyticsController.doctorWorkload);

const reportsRouter = Router();
reportsRouter.use(requireAuth, requireAdmin);
reportsRouter.get('/:type', reportRules.export, validate, analyticsController.exportReport);

export { analyticsRouter, reportsRouter };
