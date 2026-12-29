// Controller: analytics and CSV report endpoints.
import { sendSuccess } from '../utils/response.js';
import * as analyticsService from '../services/analytics.service.js';
import * as reportService from '../services/report.service.js';

export async function overview(req, res, next) {
  try {
    sendSuccess(res, { data: await analyticsService.getOverview() });
  } catch (err) {
    next(err);
  }
}

export async function priorityDistribution(req, res, next) {
  try {
    sendSuccess(res, { data: await analyticsService.getPriorityDistribution(req.query) });
  } catch (err) {
    next(err);
  }
}

export async function departmentWorkload(req, res, next) {
  try {
    sendSuccess(res, { data: await analyticsService.getDepartmentWorkload(req.query) });
  } catch (err) {
    next(err);
  }
}

export async function appointmentTrends(req, res, next) {
  try {
    sendSuccess(res, { data: await analyticsService.getAppointmentTrends(req.query) });
  } catch (err) {
    next(err);
  }
}

export async function doctorWorkload(req, res, next) {
  try {
    sendSuccess(res, { data: await analyticsService.getDoctorWorkload() });
  } catch (err) {
    next(err);
  }
}

/** GET /api/reports/:type (type ends with .csv) - authorised CSV download. */
export async function exportReport(req, res, next) {
  try {
    const type = String(req.params.type).replace(/\.csv$/, '');
    const report = await reportService.buildReport(type, req.query, req.user, { ip: req.ip });
    res.setHeader('Content-Type', report.contentType);
    res.setHeader('Content-Disposition', `attachment; filename="${report.filename}"`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.status(200).send(report.csv);
  } catch (err) {
    next(err);
  }
}
