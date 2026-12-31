// API router: every REST module is mounted under /api.
import { Router } from 'express';
import healthRoutes from './health.routes.js';
import authRoutes from './auth.routes.js';
import patientsRoutes from './patients.routes.js';
import departmentsRoutes from './departments.routes.js';
import doctorsRoutes from './doctors.routes.js';
import appointmentsRoutes from './appointments.routes.js';
import visitsRoutes from './visits.routes.js';
import queueRoutes from './queue.routes.js';
import dsaRoutes from './dsa.routes.js';
import recordsRoutes from './records.routes.js';
import { analyticsRouter, reportsRouter } from './analytics.routes.js';
import publicRoutes from './public.routes.js';
import { usersRouter, auditRouter } from './users.routes.js';
import notificationsRoutes from './notifications.routes.js';
import settingsRoutes from './settings.routes.js';
import patientPortalRoutes from './patient-portal.routes.js';
import { env } from '../config/env.js';

const router = Router();

router.use('/health', healthRoutes);
router.use('/auth', authRoutes);
router.use('/public', publicRoutes);
router.use('/patient', patientPortalRoutes);
router.use('/patients', patientsRoutes);
router.use('/departments', departmentsRoutes);
router.use('/doctors', doctorsRoutes);
router.use('/appointments', appointmentsRoutes);
router.use('/visits', visitsRoutes);
router.use('/queue', queueRoutes);
router.use('/dsa', dsaRoutes);
router.use('/records', recordsRoutes);
router.use('/analytics', analyticsRouter);
router.use('/reports', reportsRouter);
router.use('/users', usersRouter);
router.use('/audit-logs', auditRouter);
router.use('/notifications', notificationsRoutes);
router.use('/settings', settingsRoutes);

router.get('/', (req, res) => {
  res.json({
    success: true,
    data: {
      name: env.appName,
      description: 'Hospital Management System Using Priority Queue in C++ (two-role academic prototype: ADMIN & PATIENT)',
      roles: ['ADMIN', 'PATIENT'],
      apiBase: '/api',
      endpoints: [
        '/api/health', '/api/health/db', '/api/health/engine',
        '/api/auth', '/api/public', '/api/patient',
        '/api/patients', '/api/departments', '/api/doctors',
        '/api/appointments', '/api/visits', '/api/queue', '/api/dsa',
        '/api/records', '/api/analytics', '/api/reports',
        '/api/users', '/api/audit-logs', '/api/notifications', '/api/settings',
      ],
      notice: 'Academic prototype. Not for clinical use. All data is fictional.',
    },
  });
});

export default router;
