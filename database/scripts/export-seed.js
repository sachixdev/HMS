#!/usr/bin/env node
// ----------------------------------------------------------------------------
// MediQueue - export the seeded demonstration data to database/seed.sql
// The exported file contains bcrypt password HASHES (never plaintext) and can be
// loaded with:  mysql -u root -p mediqueue_db < database/seed.sql
// Usage: npm run db:export-seed   (after npm run db:seed)
// ----------------------------------------------------------------------------
import fs from 'node:fs';
import path from 'node:path';
import {
  DB_DIR,
  assertSafeDbName,
  dbConfig,
  createAppConnection,
  describeTarget,
  explainError,
  quoteId,
  sqlLiteral,
} from './lib.js';

// Parent tables before child tables (foreign keys stay valid even without disabling checks).
const TABLES = [
  'roles', 'priority_levels', 'departments', 'users', 'patients', 'doctors',
  'doctor_schedules', 'app_settings', 'sequence_counters', 'appointments', 'visits',
  'queue_entries', 'priority_change_history', 'medical_records', 'notifications', 'audit_logs',
];

async function main() {
  assertSafeDbName(dbConfig.database);
  console.log(`[db:export-seed] Source: ${describeTarget()}`);
  let conn;
  try {
    conn = await createAppConnection();
    const out = [];
    out.push('-- ============================================================================');
    out.push('-- MediQueue - demonstration seed data (exported by: npm run db:export-seed)');
    out.push('-- ACADEMIC PROTOTYPE. All persons, contacts, diagnoses and events are FICTIONAL.');
    out.push('-- Passwords are stored only as bcrypt hashes. Demo password: see SEED_DEMO_PASSWORD in .env');
    out.push(`-- Exported: ${new Date().toISOString()}`);
    out.push('-- Load with: mysql -u root -p mediqueue_db < database/seed.sql');
    out.push('-- ============================================================================');
    out.push('SET NAMES utf8mb4;');
    out.push('SET FOREIGN_KEY_CHECKS = 0;');
    out.push('');

    // Clear existing rows (children first).
    for (const table of [...TABLES].reverse()) out.push(`TRUNCATE TABLE ${quoteId(table)};`);
    out.push('');

    let totalRows = 0;
    for (const table of TABLES) {
      const [columns] = await conn.execute(
        `SELECT column_name AS name, extra AS extra
           FROM information_schema.columns
          WHERE table_schema = DATABASE() AND table_name = ?
          ORDER BY ordinal_position`,
        [table]
      );
      // Skip only real generated columns (VIRTUAL/STORED GENERATED). Columns with
      // "DEFAULT_GENERATED" are ordinary columns with a default and must be exported.
      const insertable = columns.filter((c) => !/(VIRTUAL|STORED) GENERATED/i.test(c.extra || '')).map((c) => c.name);
      if (insertable.length === 0) {
        throw new Error(`Table "${table}" is missing or has no exportable columns. Run "npm run db:reset" first.`);
      }
      const [rows] = await conn.query(`SELECT ${insertable.map(quoteId).join(', ')} FROM ${quoteId(table)} ORDER BY 1`);
      if (rows.length === 0) continue;
      out.push(`-- ${table}: ${rows.length} row(s)`);
      const columnList = insertable.map(quoteId).join(', ');
      for (const row of rows) {
        const values = insertable.map((name) => sqlLiteral(row[name])).join(', ');
        out.push(`INSERT INTO ${quoteId(table)} (${columnList}) VALUES (${values});`);
      }
      out.push('');
      totalRows += rows.length;
    }

    out.push('SET FOREIGN_KEY_CHECKS = 1;');
    out.push('');

    const target = path.join(DB_DIR, 'seed.sql');
    fs.writeFileSync(target, out.join('\n'), 'utf8');
    console.log(`[db:export-seed] Wrote ${totalRows} rows from ${TABLES.length} tables to ${path.relative(process.cwd(), target)}`);
  } catch (err) {
    console.error(`[db:export-seed] FAILED: ${explainError(err)}`);
    process.exitCode = 1;
  } finally {
    if (conn) await conn.end().catch(() => {});
  }
}

main();
