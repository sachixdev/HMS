// Application error with an HTTP status and a stable machine-readable code.
// Throw this from controllers/services; the central error handler formats it.
export class ApiError extends Error {
  /**
   * @param {number} status HTTP status code
   * @param {string} code Stable error code, e.g. VALIDATION_ERROR
   * @param {string} message Safe, user-facing message
   * @param {unknown} [details] Optional structured details (never sensitive data)
   */
  constructor(status, code, message, details) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    if (details !== undefined) this.details = details;
    Error.captureStackTrace?.(this, ApiError);
  }

  static badRequest(message, details) {
    return new ApiError(400, 'VALIDATION_ERROR', message, details);
  }
  static unauthorized(message = 'Authentication required.') {
    return new ApiError(401, 'UNAUTHORIZED', message);
  }
  static forbidden(message = 'You do not have permission to perform this action.') {
    return new ApiError(403, 'FORBIDDEN', message);
  }
  static notFound(resource = 'Resource') {
    return new ApiError(404, 'NOT_FOUND', `${resource} was not found.`);
  }
  static conflict(message, details) {
    return new ApiError(409, 'CONFLICT', message, details);
  }
  static invalidTransition(message) {
    return new ApiError(409, 'INVALID_STATUS_TRANSITION', message);
  }
  static serviceUnavailable(message = 'Service is temporarily unavailable.') {
    return new ApiError(503, 'SERVICE_UNAVAILABLE', message);
  }
  static engineUnavailable(message = 'The scheduling engine is unavailable. Please retry shortly.') {
    return new ApiError(503, 'ENGINE_UNAVAILABLE', message);
  }
}
