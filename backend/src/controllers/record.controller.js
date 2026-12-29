// Controller: medical record endpoints (clinical staff only).
import { sendSuccess, sendCreated } from '../utils/response.js';
import * as recordService from '../services/record.service.js';

export async function list(req, res, next) {
  try {
    const { items, meta } = await recordService.listRecords(req.query, req.user, { ip: req.ip });
    sendSuccess(res, { data: { records: items }, meta });
  } catch (err) {
    next(err);
  }
}

export async function create(req, res, next) {
  try {
    const record = await recordService.createRecord(req.body, req.user, { ip: req.ip });
    sendCreated(res, { record }, 'Medical record created.');
  } catch (err) {
    next(err);
  }
}

export async function getOne(req, res, next) {
  try {
    const record = await recordService.getRecord(req.params.id, req.user, { ip: req.ip });
    sendSuccess(res, { data: { record } });
  } catch (err) {
    next(err);
  }
}

export async function update(req, res, next) {
  try {
    const record = await recordService.updateRecord(req.params.id, req.body, req.user, { ip: req.ip });
    sendSuccess(res, { data: { record }, message: 'Medical record updated.' });
  } catch (err) {
    next(err);
  }
}
