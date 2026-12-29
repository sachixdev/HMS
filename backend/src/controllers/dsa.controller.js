// Controller: DSA visualiser endpoints. All data comes from the real C++ engine.
import { ApiError } from '../utils/ApiError.js';
import { sendSuccess } from '../utils/response.js';
import * as dsaService from '../services/dsa.service.js';
import * as demoHeap from '../services/demo-heap.service.js';

export async function status(req, res, next) {
  try {
    sendSuccess(res, { data: await dsaService.getEngineStatus() });
  } catch (err) {
    next(err);
  }
}

export async function stats(req, res, next) {
  try {
    sendSuccess(res, { data: await dsaService.getStats() });
  } catch (err) {
    next(err);
  }
}

export async function heap(req, res, next) {
  try {
    sendSuccess(res, { data: await dsaService.getHeap(req.params.departmentId) });
  } catch (err) {
    next(err);
  }
}

export async function tree(req, res, next) {
  try {
    sendSuccess(res, { data: await dsaService.getTree(req.params.departmentId) });
  } catch (err) {
    next(err);
  }
}

export async function ordered(req, res, next) {
  try {
    sendSuccess(res, { data: await dsaService.getOrdered(req.params.departmentId) });
  } catch (err) {
    next(err);
  }
}

export async function traces(req, res, next) {
  try {
    const departmentId = req.query.departmentId ? Number(req.query.departmentId) : undefined;
    if (departmentId !== undefined && (!Number.isInteger(departmentId) || departmentId < 1)) {
      throw ApiError.badRequest('departmentId must be a positive integer.');
    }
    const limit = req.query.limit ? Number(req.query.limit) : 50;
    if (!Number.isInteger(limit) || limit < 1 || limit > 200) throw ApiError.badRequest('limit must be between 1 and 200.');
    sendSuccess(res, { data: { traces: dsaService.listTraces({ departmentId, limit }) } });
  } catch (err) {
    next(err);
  }
}

export async function trace(req, res, next) {
  try {
    const item = dsaService.getTrace(String(req.params.traceId));
    if (!item) throw new ApiError(404, 'NOT_FOUND', 'Trace was not found. Traces are kept in memory for the most recent operations only.');
    sendSuccess(res, { data: { trace: item } });
  } catch (err) {
    next(err);
  }
}

// ---------------------------------------------- isolated demo heap (DSA Lab)
export async function demoView(req, res, next) {
  try {
    sendSuccess(res, { data: await demoHeap.getView() });
  } catch (err) {
    next(err);
  }
}

export async function demoInsert(req, res, next) {
  try {
    sendSuccess(res, { data: await demoHeap.insertEntry(req.body), message: 'Entry inserted into the demo heap.' });
  } catch (err) {
    next(err);
  }
}

export async function demoExtract(req, res, next) {
  try {
    sendSuccess(res, { data: await demoHeap.extractMax(), message: 'Maximum entry extracted.' });
  } catch (err) {
    next(err);
  }
}

export async function demoPriority(req, res, next) {
  try {
    sendSuccess(res, { data: await demoHeap.updatePriority(req.params.queueEntryId, req.body), message: 'Priority updated.' });
  } catch (err) {
    next(err);
  }
}

export async function demoRemove(req, res, next) {
  try {
    sendSuccess(res, { data: await demoHeap.removeEntry(req.params.queueEntryId), message: 'Entry removed.' });
  } catch (err) {
    next(err);
  }
}

export async function demoReset(req, res, next) {
  try {
    sendSuccess(res, { data: await demoHeap.resetDemo(), message: 'Demo heap rebuilt from sample entries.' });
  } catch (err) {
    next(err);
  }
}
