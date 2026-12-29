// Shared helpers for the MediQueue database tooling (init / migrate / seed).
// Loads credentials from the project-root .env file; nothing is hardcoded.
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import mysql from 'mysql2/promise';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export const PROJECT_ROOT = path.resolve(__dirname, '..', '..');
export const DB_DIR = path.join(PROJECT_ROOT, 'database');
export const MIGRATIONS_DIR = path.join(DB_DIR, 'migrations');

dotenv.config({ path: path.join(PROJECT_ROOT, '.env'), quiet: true });

const toBool = (value, fallback = false) => {
  if (value === undefined || value === null || value === '') return fallback;
  return ['true', '1', 'yes', 'on'].includes(String(value).trim().toLowerCase());
};

function buildSslConfig() {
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
}

export const dbConfig = {
  host: process.env.DB_HOST || '127.0.0.1',
  port: Number(process.env.DB_PORT || 3306),
  user: process.env.DB_USER || 'root',
  password: process.env.DB_PASSWORD ?? '',
  database: process.env.DB_NAME || 'mediqueue_db',
  connectionLimit: Number(process.env.DB_CONNECTION_LIMIT || 5),
  connectTimeout: Number(process.env.DB_CONNECT_TIMEOUT_MS || 10000),
  ssl: buildSslConfig(),
};

/** Database name must be a safe SQL identifier because init.js substitutes it into schema.sql. */
export function assertSafeDbName(name) {
  if (!/^[A-Za-z0-9_]{1,64}$/.test(name)) {
    throw new Error(`Unsafe DB_NAME "${name}". Use only letters, digits and underscore.`);
  }
  return name;
}

/** Connection without selecting a database (used to CREATE DATABASE). */
export async function createAdminConnection() {
  return mysql.createConnection({
    host: dbConfig.host,
    port: dbConfig.port,
    user: dbConfig.user,
    password: dbConfig.password,
    connectTimeout: dbConfig.connectTimeout,
    multipleStatements: true,
    charset: 'utf8mb4',
    ...(dbConfig.ssl ? { ssl: dbConfig.ssl } : {}),
  });
}

/** Connection with the application database selected. */
export async function createAppConnection({ multipleStatements = false } = {}) {
  return mysql.createConnection({
    host: dbConfig.host,
    port: dbConfig.port,
    user: dbConfig.user,
    password: dbConfig.password,
    database: dbConfig.database,
    connectTimeout: dbConfig.connectTimeout,
    multipleStatements,
    charset: 'utf8mb4',
    dateStrings: true,
    ...(dbConfig.ssl ? { ssl: dbConfig.ssl } : {}),
  });
}

export function describeTarget() {
  return `${dbConfig.user}@${dbConfig.host}:${dbConfig.port}/${dbConfig.database}`;
}

/** Wrap a MySQL error into a short, readable message. */
export function explainError(err) {
  if (err && err.code === 'ECONNREFUSED') {
    return `Cannot reach MySQL at ${dbConfig.host}:${dbConfig.port}. Is the MySQL service running?`;
  }
  if (err && err.code === 'ER_ACCESS_DENIED_ERROR') {
    return `MySQL rejected the credentials for user "${dbConfig.user}". Check DB_USER / DB_PASSWORD in .env.`;
  }
  if (err && err.code === 'ER_BAD_DB_ERROR') {
    return `Database "${dbConfig.database}" does not exist. Run "npm run db:init" first.`;
  }
  return err ? err.message : String(err);
}

export function readSqlFile(filePath) {
  return fs.readFileSync(filePath, 'utf8');
}

/** Quote an identifier for MySQL. */
export function quoteId(name) {
  return '`' + String(name).replace(/`/g, '``') + '`';
}

/** Format a JS value as an SQL literal (used only by export-seed.js for trusted DB values). */
export function sqlLiteral(value) {
  if (value === null || value === undefined) return 'NULL';
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : 'NULL';
  if (typeof value === 'boolean') return value ? '1' : '0';
  if (value instanceof Date) return `'${value.toISOString().slice(0, 19).replace('T', ' ')}'`;
  if (typeof value === 'object') return sqlLiteral(JSON.stringify(value));
  const s = String(value)
    .replace(/\\/g, '\\\\')
    .replace(/'/g, "\\'")
    .replace(/\n/g, '\\n')
    .replace(/\r/g, '\\r')
    .replace(/\0/g, '\\0');
  return `'${s}'`;
}
