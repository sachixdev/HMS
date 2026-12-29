// Minimal structured logger. Writes JSON lines to stdout (info/warn) and stderr (error).
// Passwords, session IDs and clinical content must never be passed to the logger.
const write = (level, message, meta) => {
  const entry = { time: new Date().toISOString(), level, message };
  if (meta !== undefined) entry.meta = meta;
  const line = JSON.stringify(entry);
  if (level === 'error') console.error(line);
  else console.log(line);
};

export const logger = {
  info: (message, meta) => write('info', message, meta),
  warn: (message, meta) => write('warn', message, meta),
  error: (message, meta) => write('error', message, meta),
  http: (message, meta) => write('http', message, meta),
};
