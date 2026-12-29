// Routes: /api/analytics and /api/reports
import { Router } from 'express';
import * as analyticsController from '../controllers/analytics.controller.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { analyticsRules, reportRules } from '../validators/index.js';

const analyticsRouter = Router();
analyticsRouter.use(requireAuth, requireRole('ADMIN', 'DOCTOR', 'RECEPTIONIST'));
analyticsRouter.get('/overview', analyticsController.overview);
analyticsRouter.get('/priority-distribution', analyticsRules.range, validate, analyticsController.priorityDistribution);
analyticsRouter.get('/department-workload', analyticsRules.range, validate, analyticsController.departmentWorkload);
analyticsRouter.get('/appointment-trends', analyticsRules.trends, validate, analyticsController.appointmentTrends);
analyticsRouter.get('/doctor-workload', analyticsController.doctorWorkload);

// CSV export: role per report type is checked in report.service (ADMIN/RECEPTIONIST/DOCTOR by type).
const reportsRouter = Router();
reportsRouter.use(requireAuth);
reportsRouter.get('/:type', reportRules.export, validate, analyticsController.exportReport);

export { analyticsRouter, reportsRouter };
