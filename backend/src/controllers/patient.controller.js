// Controller: patient endpoints.
import { sendSuccess, sendCreated } from '../utils/response.js';
import * as patientService from '../services/patient.service.js';

export async function list(req, res, next) {
  try {
    const { items, meta } = await patientService.listPatients(req.query);
    sendSuccess(res, { data: { patients: items }, meta });
  } catch (err) {
    next(err);
  }
}

export async function create(req, res, next) {
  try {
    const patient = await patientService.createPatient(req.body, req.user, { ip: req.ip });
    sendCreated(res, { patient }, 'Patient registered successfully.');
  } catch (err) {
    next(err);
  }
}

export async function getOne(req, res, next) {
  try {
    const patient = await patientService.getPatient(req.params.id);
    sendSuccess(res, { data: { patient } });
  } catch (err) {
    next(err);
  }
}

export async function update(req, res, next) {
  try {
    const patient = await patientService.updatePatient(req.params.id, req.body, req.user, { ip: req.ip });
    sendSuccess(res, { data: { patient }, message: 'Patient updated.' });
  } catch (err) {
    next(err);
  }
}

export async function visits(req, res, next) {
  try {
    const result = await patientService.getPatientVisits(req.params.id, req.query);
    sendSuccess(res, { data: result, meta: result.meta });
  } catch (err) {
    next(err);
  }
}

export async function appointments(req, res, next) {
  try {
    const result = await patientService.getPatientAppointments(req.params.id, req.query);
    sendSuccess(res, { data: result, meta: result.meta });
  } catch (err) {
    next(err);
  }
}
