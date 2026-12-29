// CSV builder. Cells are quoted per RFC 4180 and guarded against formula injection:
// a cell that starts with = + - @ TAB or CR is prefixed with an apostrophe.
export function csvCell(value) {
  if (value === null || value === undefined) return '';
  let text = value instanceof Date ? value.toISOString() : String(value);
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  if (/[",\r\n]/.test(text)) return `"${text.replace(/"/g, '""')}"`;
  return text;
}

/**
 * @param {{columns: string[], rows: Array<Array<unknown>>}} input
 * @returns {string} CSV text (UTF-8, CRLF line endings)
 */
export function toCsv({ columns, rows }) {
  const lines = [columns.map(csvCell).join(',')];
  for (const row of rows) lines.push(row.map(csvCell).join(','));
  return `${lines.join('\r\n')}\r\n`;
}

/** Safe attachment filename: mediqueue-<type>-YYYYMMDD.csv */
export function csvAttachmentName(type, date = new Date()) {
  const stamp = `${date.getUTCFullYear()}${String(date.getUTCMonth() + 1).padStart(2, '0')}${String(date.getUTCDate()).padStart(2, '0')}`;
  return `mediqueue-${type}-${stamp}.csv`;
}
