// Request validation middleware (express-validator).
// Route files attach validation chains, then this middleware. It returns a 400
// with field-level details and never echoes the full request body.
import { validationResult } from 'express-validator';
import { ApiError } from '../utils/ApiError.js';

export function validate(req, res, next) {
  const result = validationResult(req);
  if (result.isEmpty()) return next();
  const details = result.array({ onlyFirstError: true }).map((err) => ({
    field: err.path ?? err.param ?? 'request',
    message: err.msg,
  }));
  return next(new ApiError(400, 'VALIDATION_ERROR', 'Request validation failed.', details));
}
