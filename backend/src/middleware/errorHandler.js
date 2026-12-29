// Centralised error handler. Converts known errors into the standard JSON error
// envelope. Stack traces and SQL text are logged server-side, never sent to clients.
import { ApiError } from '../utils/ApiError.js';
import { env } from '../config/env.js';
import { logger } from '../utils/logger.js';

const MYSQL_ERROR_MAP = {
  ER_DUP_ENTRY: [409, 'DUPLICATE_RECORD', 'A record with the same unique value already exists.'],
  ER_NO_REFERENCED_ROW: [409, 'INVALID_REFERENCE', 'A referenced record does not exist.'],
  ER_NO_REFERENCED_ROW_2: [409, 'INVALID_REFERENCE', 'A referenced record does not exist.'],
  ER_ROW_IS_REFERENCED: [409, 'RECORD_IN_USE', 'This record is used by other records and cannot be changed or removed.'],
  ER_ROW_IS_REFERENCED_2: [409, 'RECORD_IN_USE', 'This record is used by other records and cannot be changed or removed.'],
  ER_CHECK_CONSTRAINT_VIOLATED: [400, 'CONSTRAINT_VIOLATION', 'The data violates a database rule.'],
  ER_WARN_DATA_OUT_OF_RANGE: [400, 'INVALID_VALUE', 'A value is outside the allowed range.'],
  ER_TRUNCATED_WRONG_VALUE: [400, 'INVALID_VALUE', 'A value has an invalid format.'],
  ER_TRUNCATED_WRONG_VALUE_FOR_FIELD: [400, 'INVALID_VALUE', 'A value has an invalid format.'],
  ER_DATA_TOO_LONG: [400, 'INVALID_VALUE', 'A value is too long.'],
  ER_BAD_NULL_ERROR: [400, 'MISSING_FIELD', 'A required field is missing.'],
  ER_NO_DEFAULT_FOR_FIELD: [400, 'MISSING_FIELD', 'A required field is missing.'],
  ECONNREFUSED: [503, 'DATABASE_UNAVAILABLE', 'The database is unavailable.'],
  PROTOCOL_CONNECTION_LOST: [503, 'DATABASE_UNAVAILABLE', 'The database connection was lost.'],
  ETIMEDOUT: [503, 'DATABASE_UNAVAILABLE', 'A database operation timed out.'],
  ER_LOCK_WAIT_TIMEOUT: [503, 'DATABASE_BUSY', 'The database is busy. Please retry.'],
  ER_LOCK_DEADLOCK: [409, 'CONFLICT_RETRY', 'A conflicting update happened at the same time. Please retry.'],
};

// eslint-disable-next-line no-unused-vars
export function errorHandler(err, req, res, next) {
  if (res.headersSent) return next(err);

  let status = 500;
  let code = 'INTERNAL_ERROR';
  let message = 'An unexpected error occurred.';
  let details;

  if (err instanceof ApiError) {
    status = err.status;
    code = err.code;
    message = err.message;
    details = err.details;
  } else if (err?.type === 'entity.parse.failed') {
    status = 400;
    code = 'INVALID_JSON';
    message = 'The request body is not valid JSON.';
  } else if (err?.type === 'entity.too.large') {
    status = 413;
    code = 'PAYLOAD_TOO_LARGE';
    message = 'The request body is too large.';
  } else if (err?.type === 'charset.unsupported' || err?.type === 'encoding.unsupported') {
    status = 400;
    code = 'INVALID_REQUEST';
    message = 'Unsupported request encoding.';
  } else if (err?.code && MYSQL_ERROR_MAP[err.code]) {
    [status, code, message] = MYSQL_ERROR_MAP[err.code];
  } else if (err?.code === 'ERR_INVALID_ARG_TYPE' || err?.code === 'ERR_INVALID_ARG_VALUE') {
    status = 400;
    code = 'INVALID_PARAMETER';
    message = 'A request parameter has an invalid type or value.';
  }

  if (status >= 500) {
    logger.error('Unhandled request error', {
      method: req.method,
      path: req.originalUrl,
      code: err?.code,
      message: err?.message,
      userId: req.user?.id ?? null,
    });
  }

  const body = { success: false, error: { code, message } };
  if (details !== undefined) body.error.details = details;
  if (!env.isProduction && status >= 500 && err?.message) body.error.debug = err.message;

  res.status(status).json(body);
}
