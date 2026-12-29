// Service: collects application and database health information.
// Knows nothing about HTTP; controllers translate results into responses.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { env } from '../config/env.js';
import { getPoolStats } from '../config/database.js';
import { logger } from '../utils/logger.js';
import * as systemRepo from '../repositories/system.repo.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const pkg = JSON.parse(fs.readFileSync(path.resolve(__dirname, '..', '..', 'package.json'), 'utf8'));

export const API_PHASE = 'Phase 5 - complete academic prototype';

const REQUIRED_TABLES = [
  'roles', 'users', 'patients', 'departments', 'doctors', 'doctor_schedules', 'appointments',
  'visits', 'queue_entries', 'priority_levels', 'priority_change_history', 'medical_records',
  'notifications', 'audit_logs', 'app_settings', 'sequence_counters', 'auth_tokens',
];

/** Cheap liveness check: the process is up and can answer HTTP. */
export function getLiveness() {
  return {
    status: 'ok',
    service: 'mediqueue-api',
    version: pkg.version,
    phase: API_PHASE,
    environment: env.nodeEnv,
    uptimeSeconds: Number(process.uptime().toFixed(1)),
    timestamp: new Date().toISOString(),
  };
}

/** Deep health check: opens a real connection and inspects schema state. */
export async function getDatabaseHealth() {
  try {
    const ping = await systemRepo.ping();
    const tables = await systemRepo.listTables();
    const migrations = await systemRepo.listAppliedMigrations();
    const missingTables = REQUIRED_TABLES.filter((name) => !tables.includes(name));
    const hasSchema = missingTables.length === 0;
    let seed = null;
    if (hasSchema) seed = await systemRepo.seedSummary();

    return {
      status: hasSchema ? 'up' : 'degraded',
      database: ping.db,
      serverVersion: ping.version,
      serverTime: ping.server_time,
      latencyMs: ping.latencyMs,
      tableCount: tables.length,
      expectedTableCount: REQUIRED_TABLES.length,
      missingTables,
      migrationsApplied: migrations.map((m) => m.name),
      seed,
      pool: getPoolStats(),
    };
  } catch (err) {
    logger.error('Database health check failed', { code: err.code, message: err.message });
    return {
      status: 'down',
      message: 'Cannot reach the MySQL database. Check that MySQL is running and that .env has correct DB settings.',
    };
  }
}
