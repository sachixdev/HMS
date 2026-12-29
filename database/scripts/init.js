#!/usr/bin/env node
// ----------------------------------------------------------------------------
// MediQueue - database initialisation
// Creates the database from database/schema.sql (drops and recreates all tables).
// Usage: npm run db:init
// ----------------------------------------------------------------------------
import path from 'node:path';
import {
  PROJECT_ROOT,
  MIGRATIONS_DIR,
  dbConfig,
  assertSafeDbName,
  createAdminConnection,
  describeTarget,
  explainError,
  readSqlFile,
} from './lib.js';

async function main() {
  const dbName = assertSafeDbName(dbConfig.database);
  const schemaPath = path.join(PROJECT_ROOT, 'database', 'schema.sql');
  let sql = readSqlFile(schemaPath);

  // schema.sql uses "mediqueue_db" as the canonical name. When DB_NAME differs,
  // substitute it so the script always targets the configured database.
  if (dbName !== 'mediqueue_db') {
    sql = sql
      .replace(/CREATE DATABASE IF NOT EXISTS mediqueue_db/g, `CREATE DATABASE IF NOT EXISTS \`${dbName}\``)
      .replace(/^USE mediqueue_db;/m, `USE \`${dbName}\`;`);
  }

  console.log(`[db:init] Target: ${describeTarget()}`);
  let connection;
  try {
    connection = await createAdminConnection();
    await connection.query(sql);
    const [tables] = await connection.query(
      `SELECT table_name AS name
         FROM information_schema.tables
        WHERE table_schema = ? AND table_type = 'BASE TABLE'
        ORDER BY table_name`,
      [dbName]
    );
    console.log(`[db:init] Schema applied. ${tables.length} tables created in "${dbName}":`);
    console.log('[db:init] ' + tables.map((t) => t.name).join(', '));
    console.log('[db:init] Next steps: "npm run db:migrate" (optional, records migrations) and "npm run db:seed".');
  } catch (err) {
    console.error(`[db:init] FAILED: ${explainError(err)}`);
    process.exitCode = 1;
  } finally {
    if (connection) await connection.end().catch(() => {});
  }
}

main();
