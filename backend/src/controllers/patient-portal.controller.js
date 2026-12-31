// Controller: patient self-service portal (strictly ownership-scoped).
import { sendSuccess, sendCreated } from '../utils/response.js';
import * as portalService from '../services/patient-portal.service.js';
import * as doctorService from '../services/doctor.service.js';

export async function dashboard(req, res, next) {
  try {
    sendSuccess(res, { data: await portalService.getDashboard(req.user) });
  } catch (err) {
    next(err);
  }
}

export async function listAppointments(req, res, next) {
  try {
    const { items, meta } = await portalService.listMyAppointments(req.user, req.query);
    sendSuccess(res, { data: { appointments: items }, meta });
  } catch (err) {
    next(err);
  }
}

export async function bookAppointment(req, res, next) {
  try {
    const appointment = await portalService.bookMyAppointment(req.user, req.body, { ip: req.ip });
    sendCreated(res, { appointment }, 'Appointment request submitted.');
  } catch (err) {
    next(err);
  }
}

export async function rescheduleAppointment(req, res, next) {
  try {
    const appointment = await portalService.rescheduleMyAppointment(req.user, req.params.id, req.body, { ip: req.ip });
    sendSuccess(res, { data: { appointment }, message: 'Appointment rescheduled.' });
  } catch (err) {
    next(err);
  }
}

export async function cancelAppointment(req, res, next) {
  try {
    const appointment = await portalService.cancelMyAppointment(req.user, req.params.id, req.body, { ip: req.ip });
    sendSuccess(res, { data: { appointment }, message: 'Appointment cancelled.' });
  } catch (err) {
    next(err);
  }
}

export async function myQueue(req, res, next) {
  try {
    sendSuccess(res, { data: await portalService.getMyQueue(req.user) });
  } catch (err) {
    next(err);
  }
}

export async function listDoctors(req, res, next) {
  try {
    sendSuccess(res, { data: { doctors: await portalService.listDoctors(req.query) } });
  } catch (err) {
    next(err);
  }
}

export async function doctorSlots(req, res, next) {
  try {
    sendSuccess(res, { data: await doctorService.getSlots(req.params.id, req.query.date) });
  } catch (err) {
    next(err);
  }
}

export async function listDepartments(req, res, next) {
  try {
    sendSuccess(res, { data: { departments: await portalService.listDepartments() } });
  } catch (err) {
    next(err);
  }
}

export async function listVisits(req, res, next) {
  try {
    sendSuccess(res, { data: await portalService.listMyVisits(req.user, req.query) });
  } catch (err) {
    next(err);
  }
}

export async function listRecords(req, res, next) {
  try {
    const { items, meta } = await portalService.listMyRecords(req.user, req.query, { ip: req.ip });
    sendSuccess(res, { data: { records: items }, meta });
  } catch (err) {
    next(err);
  }
}

export async function getRecord(req, res, next) {
  try {
    sendSuccess(res, { data: { record: await portalService.getMyRecord(req.user, req.params.id, { ip: req.ip }) } });
  } catch (err) {
    next(err);
  }
}

export async function getProfile(req, res, next) {
  try {
    sendSuccess(res, { data: { profile: await portalService.getMyProfile(req.user) } });
  } catch (err) {
    next(err);
  }
}

export async function updateProfile(req, res, next) {
  try {
    const profile = await portalService.updateMyProfile(req.user, req.body, { ip: req.ip });
    sendSuccess(res, { data: { profile }, message: 'Profile updated.' });
  } catch (err) {
    next(err);
  }
}
