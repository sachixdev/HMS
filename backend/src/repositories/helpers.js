// Small helpers shared by repository modules (SQL fragments only, no business rules).

/**
 * Build a parameterised UPDATE SET clause from a field object and a whitelist
 * mapping (camelCase key -> column name). Unknown keys are ignored.
 * @returns {{ clause: string, params: unknown[] } | null}
 */
export function buildUpdate(fields, columnMap) {
  const sets = [];
  const params = [];
  for (const [key, value] of Object.entries(fields)) {
    if (value === undefined) continue;
    const column = columnMap[key];
    if (!column) continue;
    sets.push(`${column} = ?`);
    params.push(value);
  }
  if (sets.length === 0) return null;
  return { clause: sets.join(', '), params };
}

/** '?, ?, ?' for an IN (...) list. */
export function placeholders(count) {
  return Array.from({ length: count }, () => '?').join(', ');
}

/** Convert a MySQL COUNT/SUM value to a JS number. */
export function toNumber(value) {
  if (value === null || value === undefined) return 0;
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

/** Convert a MySQL AVG/ROUND DECIMAL string to a JS number or null. */
export function toNullableNumber(value) {
  if (value === null || value === undefined) return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}
