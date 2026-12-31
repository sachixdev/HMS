// Central configuration. Values come from the project-root .env file.
// No credentials are hardcoded here.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

/** Absolute path of the project root (parent of backend/). */
export const PROJECT_ROOT = path.resolve(__dirname, '..', '..', '..');

dotenv.config({ path: path.join(PROJECT_ROOT, '.env'), quiet: true });

const toInt = (value, fallback) => {
  const parsed = Number.parseInt(value ?? '', 10);
  return Number.isFinite(parsed) ? parsed : fallback;
};
const toList = (value) =>
  (value ?? '')
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);

const toBool = (value, fallback = false) => {
  if (value === undefined || value === null || value === '') return fallback;
  return ['true', '1', 'yes', 'on'].includes(String(value).trim().toLowerCase());
};
const toTrustProxy = (value) => {
  if (value === undefined || value === null || value === '') return false;
  const trimmed = String(value).trim().toLowerCase();
  if (trimmed === 'false' || trimmed === '0') return false;
  if (trimmed === 'true') return true;
  const hops = Number.parseInt(trimmed, 10);
  return Number.isInteger(hops) && hops > 0 ? hops : trimmed;
};
const buildMysqlSsl = () => {
  if (!toBool(process.env.DB_SSL, false)) return undefined;
  const ssl = { rejectUnauthorized: toBool(process.env.DB_SSL_REJECT_UNAUTHORIZED, true) };
  const rawCa = process.env.DB_SSL_CA?.trim();
  if (rawCa) {
    if (rawCa.includes('BEGIN CERTIFICATE')) {
      ssl.ca = rawCa.replace(/\\n/g, '\n');
    } else if (fs.existsSync(rawCa)) {
      ssl.ca = fs.readFileSync(rawCa, 'utf8');
    }
  }
  return ssl;
};

const nodeEnv = process.env.NODE_ENV || 'development';
const isProduction = nodeEnv === 'production';
const authTokenTtlMs = toInt(process.env.AUTH_TOKEN_TTL_MS, 8 * 60 * 60 * 1000);
if (!Number.isSafeInteger(authTokenTtlMs) || authTokenTtlMs <= 0) {
  throw new Error('AUTH_TOKEN_TTL_MS must be a positive safe integer.');
}
const sessionTtlMs = toInt(process.env.SESSION_TTL_MS, authTokenTtlMs);
if (!Number.isSafeInteger(sessionTtlMs) || sessionTtlMs <= 0) {
  throw new Error('SESSION_TTL_MS must be a positive safe integer.');
}
const cookieSecure = toBool(process.env.COOKIE_SECURE, isProduction);

const defaultEngineBinary = process.platform === 'win32' ? 'cpp-engine/build/mediqueue_engine.exe' : 'cpp-engine/build/mediqueue_engine';

export const env = Object.freeze({
  nodeEnv,
  isProduction,
  isTest: nodeEnv === 'test',
  host: process.env.HOST || '127.0.0.1',
  port: toInt(process.env.PORT, 3000),
  appName: process.env.APP_NAME || 'MediQueue',

  db: Object.freeze({
    host: process.env.DB_HOST || '127.0.0.1',
    port: toInt(process.env.DB_PORT, 3306),
    user: process.env.DB_USER || 'root',
    password: process.env.DB_PASSWORD ?? '',
    database: process.env.DB_NAME || 'mediqueue_db',
    connectionLimit: toInt(process.env.DB_CONNECTION_LIMIT, 10),
    connectTimeoutMs: toInt(process.env.DB_CONNECT_TIMEOUT_MS, 10000),
    ssl: buildMysqlSsl(),
  }),

  engine: Object.freeze({
    // Relative paths are resolved against the project root.
    path: path.resolve(PROJECT_ROOT, process.env.ENGINE_PATH || defaultEngineBinary),
    requestTimeoutMs: toInt(process.env.ENGINE_REQUEST_TIMEOUT_MS, 10000),
    maxRestarts: toInt(process.env.ENGINE_MAX_RESTARTS, 5),
    restartDelayMs: toInt(process.env.ENGINE_RESTART_DELAY_MS, 300),
    maxRestartWindowMs: toInt(process.env.ENGINE_RESTART_WINDOW_MS, 60000),
  }),

  authToken: Object.freeze({
    ttlMs: authTokenTtlMs,
  }),

  session: Object.freeze({
    cookieName: 'mediqueue.sid',
    ttlMs: sessionTtlMs,
    secure: cookieSecure,
    sameSite: 'Lax',
  }),

  bcryptRounds: toInt(process.env.BCRYPT_ROUNDS, 10),

  rateLimit: Object.freeze({
    loginWindowMs: toInt(process.env.LOGIN_RATE_LIMIT_WINDOW_MS, 15 * 60 * 1000),
    loginMax: toInt(process.env.LOGIN_RATE_LIMIT_MAX, 10),
    publicWindowMs: toInt(process.env.PUBLIC_RATE_LIMIT_WINDOW_MS, 60 * 1000),
    publicMax: toInt(process.env.PUBLIC_RATE_LIMIT_MAX, 120),
    apiWindowMs: toInt(process.env.API_RATE_LIMIT_WINDOW_MS, 15 * 60 * 1000),
    apiMax: toInt(process.env.API_RATE_LIMIT_MAX, 1200),
  }),

  corsOrigins: toList(process.env.CORS_ORIGINS),
  trustProxy: toTrustProxy(process.env.TRUST_PROXY),
});

/** True when the database password is missing. Only an empty password is allowed, never a guess. */
export function isDatabasePasswordMissing() {
  return process.env.DB_PASSWORD === undefined || process.env.DB_PASSWORD === '';
}
