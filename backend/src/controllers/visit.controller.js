// Controller: visit endpoints.
import { sendSuccess, sendCreated } from '../utils/response.js';
import * as visitService from '../services/visit.service.js';

export async function list(req, res, next) {
  try {
    const { items, meta } = await visitService.listVisits(req.query);
    sendSuccess(res, { data: { visits: items }, meta });
  } catch (err) {
    next(err);
  }
}

export async function create(req, res, next) {
  try {
    const visit = await visitService.createVisit(req.body, req.user, { ip: req.ip });
    sendCreated(res, { visit }, 'Visit created.');
  } catch (err) {
    next(err);
  }
}

export async function getOne(req, res, next) {
  try {
    const visit = await visitService.getVisit(req.params.id, req.user);
    sendSuccess(res, { data: { visit } });
  } catch (err) {
    next(err);
  }
}

export async function close(req, res, next) {
  try {
    const visit = await visitService.closeVisit(req.params.id, req.user, { ip: req.ip });
    sendSuccess(res, { data: { visit }, message: 'Visit closed.' });
  } catch (err) {
    next(err);
  }
}
