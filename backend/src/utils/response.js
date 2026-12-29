// Helpers that keep every API response in one consistent JSON envelope.
// Success: { success: true, data: ..., meta?: {...} }
// Failure: { success: false, error: { code, message, details? } }
export function sendSuccess(res, { status = 200, data = null, message, meta } = {}) {
  const body = { success: true, data };
  if (message) body.message = message;
  if (meta !== undefined) body.meta = meta;
  return res.status(status).json(body);
}

export function sendCreated(res, data, message, meta) {
  return sendSuccess(res, { status: 201, data, message, meta });
}

export function sendNoContent(res) {
  return res.status(204).end();
}

/** Pagination metadata for list responses. */
export function paginationMeta({ page, limit, total }) {
  return { page, limit, total, totalPages: limit > 0 ? Math.ceil(total / limit) : 0 };
}
