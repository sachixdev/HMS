#!/usr/bin/env node
// ----------------------------------------------------------------------------
// MediQueue - incremental migration runner
// Applies database/migrations/*.sql in filename order and records each applied
// migration (with a SHA-256 checksum) in the schema_migrations table.
// Usage: npm run db:migrate
// ----------------------------------------------------------------------------
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {
  MIGRATIONS_DIR,
  assertSafeDbName,
  dbConfig,
  createAdminConnection,
  createAppConnection,
  describeTarget,
  explainError,
  readSqlFile,
} from './lib.js';

const MIGRATION_TABLE = `
CREATE TABLE IF NOT EXISTS schema_migrations (
  id         INT UNSIGNED NOT NULL AUTO_INCREMENT,
  name       VARCHAR(255) NOT NULL,
  checksum   CHAR(64)     NOT NULL,
  applied_at DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_schema_migrations_name (name)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci
  COMMENT='Applied database migrations';`;

function sha256(text) {
  return crypto.createHash('sha256').update(text, 'utf8').digest('hex');
}

async function main() {
  const dbName = assertSafeDbName(dbConfig.database);
  console.log(`[db:migrate] Target: ${describeTarget()}`);
  let connection;
  try {
    // Prefer connecting directly to the target DB so restricted managed MySQL
    // users without CREATE DATABASE privilege can run migrations.
    try {
      connection = await createAppConnection({ multipleStatements: true });
    } catch (err) {
      if (err?.code !== 'ER_BAD_DB_ERROR') throw err;
      connection = await createAdminConnection();
      await connection.query(
        `CREATE DATABASE IF NOT EXISTS \`${dbName}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci`
      );
      await connection.query(`USE \`${dbName}\``);
    }
    await connection.query(MIGRATION_TABLE);

    const files = fs
      .readdirSync(MIGRATIONS_DIR)
      .filter((f) => /^\d+_.+\.sql$/.test(f))
      .sort();

    const [appliedRows] = await connection.query('SELECT name, checksum FROM schema_migrations');
    const applied = new Map(appliedRows.map((r) => [r.name, r.checksum]));

    let appliedCount = 0;
    for (const file of files) {
      const sql = readSqlFile(path.join(MIGRATIONS_DIR, file));
      const checksum = sha256(sql);
      if (applied.has(file)) {
        if (applied.get(file) !== checksum) {
          console.warn(`[db:migrate] WARNING: ${file} changed after it was applied (checksum mismatch).`);
        } else {
          console.log(`[db:migrate] skip   ${file} (already applied)`);
        }
        continue;
      }
      // DDL statements in MySQL cause an implicit commit, so a migration is
      // applied statement-by-statement by the server; every migration file is
      // written with IF NOT EXISTS to stay safe when re-run after a failure.
      await connection.query(sql);
      await connection.query('INSERT INTO schema_migrations (name, checksum) VALUES (?, ?)', [file, checksum]);
      appliedCount += 1;
      console.log(`[db:migrate] apply  ${file}`);
    }
    console.log(`[db:migrate] Done. ${appliedCount} migration(s) applied, ${files.length} total.`);
  } catch (err) {
    console.error(`[db:migrate] FAILED: ${explainError(err)}`);
    process.exitCode = 1;
  } finally {
    if (connection) await connection.end().catch(() => {});
  }
}

main();
