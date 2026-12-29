// Repository: system / metadata reads used by health checks.
// Only this layer talks SQL. Services never build SQL strings themselves.
import { pingDatabase, query } from '../config/database.js';

/** Round-trip ping returning database name, server version and latency. */
export function ping() {
  return pingDatabase();
}

/** Names of all base tables in the currently selected database. */
export async function listTables() {
  const rows = await query(
    `SELECT table_name AS name
       FROM information_schema.tables
      WHERE table_schema = DATABASE() AND table_type = 'BASE TABLE'
      ORDER BY table_name`
  );
  return rows.map((row) => row.name);
}

/** Migrations recorded by database/scripts/migrate.js (empty when not used yet). */
export async function listAppliedMigrations() {
  try {
    return await query('SELECT name, applied_at FROM schema_migrations ORDER BY id');
  } catch (err) {
    if (err.code === 'ER_NO_SUCH_TABLE') return [];
    throw err;
  }
}

/** Small read-only summary that proves the seed data is present. */
export async function seedSummary() {
  const rows = await query(
    `SELECT
        (SELECT COUNT(*) FROM users)               AS users,
        (SELECT COUNT(*) FROM departments)         AS departments,
        (SELECT COUNT(*) FROM doctors)             AS doctors,
        (SELECT COUNT(*) FROM patients)            AS patients,
        (SELECT COUNT(*) FROM appointments)        AS appointments,
        (SELECT COUNT(*) FROM visits)              AS visits,
        (SELECT COUNT(*) FROM queue_entries)       AS queueEntries,
        (SELECT COUNT(*) FROM queue_entries
          WHERE status IN ('WAITING','CALLED','IN_CONSULTATION')) AS activeQueueEntries`
  );
  const summary = rows[0] ?? {};
  return Object.fromEntries(Object.entries(summary).map(([key, value]) => [key, Number(value)]));
}
