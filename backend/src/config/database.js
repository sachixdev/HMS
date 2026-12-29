// MySQL 8 access layer: mysql2/promise connection pool, prepared-statement query
// helper, transaction helper and graceful shutdown.
//
// - pool.execute() uses server-side prepared statements (values are never
//   concatenated into SQL text).
// - withTransaction() gives the callback one dedicated connection and commits or
//   rolls back automatically. Always use the provided `connection` inside it.
import mysql from 'mysql2/promise';
import { env } from './env.js';
import { logger } from '../utils/logger.js';

export const pool = mysql.createPool({
  host: env.db.host,
  port: env.db.port,
  user: env.db.user,
  password: env.db.password,
  database: env.db.database,
  waitForConnections: true,
  connectionLimit: env.db.connectionLimit,
  maxIdle: env.db.connectionLimit,
  idleTimeout: 60000,
  queueLimit: 0,
  connectTimeout: env.db.connectTimeoutMs,
  enableKeepAlive: true,
  keepAliveInitialDelay: 10000,
  charset: 'utf8mb4',
  // DATE / DATETIME / TIMESTAMP values are returned as 'YYYY-MM-DD HH:MM:SS' strings.
  dateStrings: true,
  ...(env.db.ssl ? { ssl: env.db.ssl } : {}),
});

const ISOLATION_LEVELS = new Set(['READ COMMITTED', 'REPEATABLE READ', 'SERIALIZABLE']);

/**
 * Run a prepared SELECT/INSERT/UPDATE/DELETE on the pool.
 * @returns {Promise<any>} rows for SELECT, ResultSetHeader otherwise
 */
export async function query(sql, params = []) {
  const [result] = await pool.execute(sql, params);
  return result;
}

/**
 * Run several statements inside one transaction on a dedicated connection.
 * The callback receives the connection and must use it for every statement.
 * @template T
 * @param {(connection: import('mysql2/promise').PoolConnection) => Promise<T>} work
 * @param {{ isolationLevel?: 'READ COMMITTED' | 'REPEATABLE READ' | 'SERIALIZABLE' }} [options]
 * @returns {Promise<T>}
 */
export async function withTransaction(work, options = {}) {
  const { isolationLevel } = options;
  if (isolationLevel && !ISOLATION_LEVELS.has(isolationLevel)) {
    throw new Error(`Unsupported isolation level: ${isolationLevel}`);
  }
  const connection = await pool.getConnection();
  try {
    if (isolationLevel) await connection.query(`SET TRANSACTION ISOLATION LEVEL ${isolationLevel}`);
    await connection.beginTransaction();
    const result = await work(connection);
    await connection.commit();
    return result;
  } catch (err) {
    try {
      await connection.rollback();
    } catch (rollbackErr) {
      logger.error('Transaction rollback failed', { message: rollbackErr.message });
    }
    throw err;
  } finally {
    connection.release();
  }
}

/** Snapshot of pool usage for health reporting. */
export function getPoolStats() {
  const core = pool.pool ?? {};
  const total = core._allConnections?.length ?? 0;
  const idle = core._freeConnections?.length ?? 0;
  return { connectionLimit: env.db.connectionLimit, totalConnections: total, idleConnections: idle, activeConnections: Math.max(0, total - idle) };
}

/** Actually round-trip to MySQL (SELECT 1) and measure latency. */
export async function pingDatabase() {
  const startedAt = process.hrtime.bigint();
  const [rows] = await pool.query(
    'SELECT 1 AS alive, DATABASE() AS db, VERSION() AS version, NOW() AS server_time'
  );
  const latencyMs = Number(process.hrtime.bigint() - startedAt) / 1e6;
  return { ...rows[0], latencyMs: Number(latencyMs.toFixed(2)) };
}

/**
 * Non-throwing startup health check.
 * @returns {Promise<{ok: true, info: object} | {ok: false, error: string, code?: string}>}
 */
export async function checkDatabaseHealth() {
  try {
    const info = await pingDatabase();
    return { ok: true, info };
  } catch (err) {
    return { ok: false, error: err.message, code: err.code };
  }
}

/** Close the pool during graceful shutdown. */
export async function closePool() {
  try {
    await pool.end();
  } catch (err) {
    logger.warn('Error while closing the database pool', { message: err.message });
  }
}
