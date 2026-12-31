// Controller: queue endpoints (all scheduling is executed by the C++ engine via queue.service).
import { sendSuccess, sendCreated } from '../utils/response.js';
import * as queueService from '../services/queue.service.js';

export async function view(req, res, next) {
  try {
    const data = await queueService.getQueueView(req.params.departmentId);
    sendSuccess(res, { data });
  } catch (err) {
    next(err);
  }
}

export async function next(req, res, next) {
  try {
    const data = await queueService.getNext(req.params.departmentId);
    sendSuccess(res, { data });
  } catch (err) {
    next(err);
  }
}

export async function checkIn(req, res, next) {
  try {
    const data = await queueService.checkIn(req.body, req.user, { ip: req.ip });
    sendCreated(res, data, 'Patient checked in. Token generated.');
  } catch (err) {
    next(err);
  }
}

export async function callNext(req, res, next) {
  try {
    const data = await queueService.callNext(req.params.departmentId, req.user, req.body ?? {}, { ip: req.ip });
    sendSuccess(res, { data, message: 'Next patient called.' });
  } catch (err) {
    next(err);
  }
}

export async function updatePriority(req, res, next) {
  try {
    const data = await queueService.updatePriority(req.params.id, req.body, req.user, { ip: req.ip });
    sendSuccess(res, { data, message: `Priority changed to ${data.entry.priorityName} (${data.priorityLevel}).` });
  } catch (err) {
    next(err);
  }
}

export async function startConsultation(req, res, next) {
  try {
    const data = await queueService.startConsultation(req.params.id, req.user, { ip: req.ip });
    sendSuccess(res, { data, message: 'Consultation started.' });
  } catch (err) {
    next(err);
  }
}

export async function complete(req, res, next) {
  try {
    const data = await queueService.completeConsultation(req.params.id, req.body ?? {}, req.user, { ip: req.ip });
    sendSuccess(res, { data, message: 'Consultation completed.' });
  } catch (err) {
    next(err);
  }
}

export async function requeue(req, res, next) {
  try {
    const data = await queueService.requeueEntry(req.params.id, req.user, { ip: req.ip });
    sendSuccess(res, { data, message: 'Entry returned to the waiting queue.' });
  } catch (err) {
    next(err);
  }
}

export async function transfer(req, res, next) {
  try {
    const data = await queueService.transferEntry(req.params.id, req.body, req.user, { ip: req.ip });
    sendSuccess(res, { data, message: 'Patient transferred.' });
  } catch (err) {
    next(err);
  }
}

export async function cancel(req, res, next) {
  try {
    const data = await queueService.cancelEntry(req.params.id, req.body, req.user, { ip: req.ip });
    sendSuccess(res, { data, message: 'Queue entry cancelled.' });
  } catch (err) {
    next(err);
  }
}

export async function entryHistory(req, res, next) {
  try {
    const data = await queueService.getEntryHistory(req.params.id);
    sendSuccess(res, { data });
  } catch (err) {
    next(err);
  }
}

export async function entryByToken(req, res, next) {
  try {
    const entry = await queueService.getEntryByToken(req.params.tokenId);
    sendSuccess(res, { data: { entry } });
  } catch (err) {
    next(err);
  }
}

export async function consultations(req, res, next) {
  try {
    const { items, meta } = await queueService.listConsultations(req.query);
    sendSuccess(res, { data: { consultations: items }, meta });
  } catch (err) {
    next(err);
  }
}

export async function emergency(req, res, next) {
  try {
    const entries = await queueService.listEmergencyActive();
    sendSuccess(res, { data: { entries } });
  } catch (err) {
    next(err);
  }
}
