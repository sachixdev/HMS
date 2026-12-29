import { ApiError } from '../utils/ApiError.js';

// 404 handler for every unmatched route (API and non-API).
export function notFound(req, res, next) {
  next(new ApiError(404, 'ROUTE_NOT_FOUND', `No route matches ${req.method} ${req.originalUrl}.`));
}
