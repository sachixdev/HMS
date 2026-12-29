// Controller: doctor and schedule endpoints.
import { sendSuccess, sendCreated } from '../utils/response.js';
import * as doctorService from '../services/doctor.service.js';

export async function list(req, res, next) {
  try {
    const { items, meta } = await doctorService.listDoctors(req.query);
    sendSuccess(res, { data: { doctors: items }, meta });
  } catch (err) {
    next(err);
  }
}

export async function getOne(req, res, next) {
  try {
    const doctor = await doctorService.getDoctor(req.params.id);
    sendSuccess(res, { data: { doctor } });
  } catch (err) {
    next(err);
  }
}

export async function create(req, res, next) {
  try {
    const doctor = await doctorService.registerDoctor(req.body, req.user, { ip: req.ip });
    sendCreated(res, { doctor }, 'Doctor registered.');
  } catch (err) {
    next(err);
  }
}

export async function update(req, res, next) {
  try {
    const doctor = await doctorService.updateDoctor(req.params.id, req.body, req.user, { ip: req.ip });
    sendSuccess(res, { data: { doctor }, message: 'Doctor updated.' });
  } catch (err) {
    next(err);
  }
}

export async function getSchedules(req, res, next) {
  try {
    const result = await doctorService.getSchedules(req.params.id);
    sendSuccess(res, { data: result });
  } catch (err) {
    next(err);
  }
}

export async function putSchedules(req, res, next) {
  try {
    const result = await doctorService.replaceSchedules(req.params.id, req.body.schedules, req.user, { ip: req.ip });
    sendSuccess(res, { data: result, message: 'Weekly schedule saved.' });
  } catch (err) {
    next(err);
  }
}

export async function slots(req, res, next) {
  try {
    const result = await doctorService.getSlots(req.params.id, req.query.date);
    sendSuccess(res, { data: result });
  } catch (err) {
    next(err);
  }
}
