// Controller: appointment endpoints.
import { sendSuccess, sendCreated } from '../utils/response.js';
import * as appointmentService from '../services/appointment.service.js';

export async function list(req, res, next) {
  try {
    const { items, meta } = await appointmentService.listAppointments(req.query);
    sendSuccess(res, { data: { appointments: items }, meta });
  } catch (err) {
    next(err);
  }
}

export async function getOne(req, res, next) {
  try {
    const appointment = await appointmentService.getAppointment(req.params.id);
    sendSuccess(res, { data: { appointment } });
  } catch (err) {
    next(err);
  }
}

export async function book(req, res, next) {
  try {
    const appointment = await appointmentService.bookAppointment(req.body, req.user, { ip: req.ip });
    sendCreated(res, { appointment }, 'Appointment booked.');
  } catch (err) {
    next(err);
  }
}

export async function reschedule(req, res, next) {
  try {
    const appointment = await appointmentService.rescheduleAppointment(req.params.id, req.body, req.user, { ip: req.ip });
    sendSuccess(res, { data: { appointment }, message: 'Appointment rescheduled.' });
  } catch (err) {
    next(err);
  }
}

export async function cancel(req, res, next) {
  try {
    const appointment = await appointmentService.cancelAppointment(req.params.id, req.body, req.user, { ip: req.ip });
    sendSuccess(res, { data: { appointment }, message: 'Appointment cancelled.' });
  } catch (err) {
    next(err);
  }
}

export async function checkIn(req, res, next) {
  try {
    const result = await appointmentService.checkInAppointment(req.params.id, req.body, req.user, { ip: req.ip });
    sendSuccess(res, { data: result, message: 'Appointment checked in and token generated.' });
  } catch (err) {
    next(err);
  }
}

export async function noShow(req, res, next) {
  try {
    const appointment = await appointmentService.markNoShow(req.params.id, req.user, { ip: req.ip });
    sendSuccess(res, { data: { appointment }, message: 'Appointment marked as no-show.' });
  } catch (err) {
    next(err);
  }
}

export async function approve(req, res, next) {
  try {
    const appointment = await appointmentService.approveAppointment(req.params.id, req.user, { ip: req.ip });
    sendSuccess(res, { data: { appointment }, message: 'Appointment approved and booked.' });
  } catch (err) {
    next(err);
  }
}
