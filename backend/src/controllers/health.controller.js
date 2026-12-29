// Controller: HTTP adapter for health endpoints. No business logic, no SQL.
import { sendSuccess } from '../utils/response.js';
import * as healthService from '../services/health.service.js';
import * as dsaService from '../services/dsa.service.js';

/** GET /api/health - process liveness. */
export function liveness(req, res, next) {
  try {
    sendSuccess(res, { data: healthService.getLiveness() });
  } catch (err) {
    next(err);
  }
}

/** GET /api/health/db - deep database health check (200 up/degraded, 503 down). */
export async function database(req, res, next) {
  try {
    const health = await healthService.getDatabaseHealth();
    sendSuccess(res, { status: health.status === 'down' ? 503 : 200, data: health });
  } catch (err) {
    next(err);
  }
}

/** GET /api/health/engine - scheduling engine status (state, pid, restarts). */
export async function engine(req, res, next) {
  try {
    const status = await dsaService.getEngineStatus();
    sendSuccess(res, { status: status.state === 'unavailable' || status.state === 'stopped' ? 503 : 200, data: status });
  } catch (err) {
    next(err);
  }
}
