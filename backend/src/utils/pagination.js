// Pagination helpers shared by list endpoints.
export const DEFAULT_PAGE = 1;
export const DEFAULT_LIMIT = 20;
export const MAX_LIMIT = 100;

/** Normalise page/limit from validated query values. */
export function getPagination(query = {}) {
  const page = Math.max(1, Number.parseInt(query.page ?? '', 10) || DEFAULT_PAGE);
  const requested = Number.parseInt(query.limit ?? '', 10) || DEFAULT_LIMIT;
  const limit = Math.min(MAX_LIMIT, Math.max(1, requested));
  return { page, limit, offset: (page - 1) * limit };
}

/** Escape LIKE wildcards in a user search string (the value is still passed as a bound parameter). */
export function likePattern(search) {
  const text = String(search ?? '').trim().slice(0, 100);
  return `%${text.replace(/[\\%_]/g, (ch) => `\\${ch}`)}%`;
}
