#!/usr/bin/env node
// API integration test runner.
//
// 1. Prepares a SEPARATE test database (default: mediqueue_test) with the real
//    migrations and the fictional demo seed. The development database is never used.
// 2. Checks that the compiled C++ engine binary exists (npm run engine:build).
// 3. Runs health.test.js first on the freshly seeded database (it asserts the seed
//    counts), then runs the API test files one at a time (they share the test
//    database and add records, so they must not run in parallel). Every test file
//    spawns its own isolated C++ engine child process through CppEngineService.
//
// Usage: npm run test:api     (from the project root)
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const BACKEND_DIR = path.resolve(__dirname, '..');
const ROOT = path.resolve(BACKEND_DIR, '..');
const TEST_DB = process.env.TEST_DB_NAME || 'mediqueue_test';
const ENGINE_BIN = path.join(ROOT, 'cpp-engine', 'build', process.platform === 'win32' ? 'mediqueue_engine.exe' : 'mediqueue_engine');

if (!fs.existsSync(ENGINE_BIN)) {
  console.error(`[test:api] Engine binary not found at ${ENGINE_BIN}. Run "npm run engine:build" first.`);
  process.exit(1);
}

const env = {
  ...process.env,
  NODE_ENV: 'test',
  DB_NAME: TEST_DB,
  ENGINE_PATH: process.env.ENGINE_PATH || ENGINE_BIN,
  ENGINE_REQUEST_TIMEOUT_MS: process.env.ENGINE_REQUEST_TIMEOUT_MS || '5000',
  ENGINE_RESTART_DELAY_MS: process.env.ENGINE_RESTART_DELAY_MS || '150',
  LOGIN_RATE_LIMIT_MAX: '10',
  API_RATE_LIMIT_MAX: '100000',
  PUBLIC_RATE_LIMIT_MAX: '100000',
  BCRYPT_ROUNDS: '10',
  SEED_DEMO_PASSWORD: 'MediQueue@123',
};

function run(command, args, options = {}) {
  return spawnSync(command, args, { cwd: options.cwd ?? ROOT, env, stdio: options.stdio ?? 'inherit' });
}

console.log(`[test:api] Preparing isolated test database "${TEST_DB}" (fictional seed data)...`);
for (const script of ['init.js', 'migrate.js', 'seed.js']) {
  const result = run(process.execPath, [path.join(ROOT, 'database', 'scripts', script)], { stdio: 'ignore' });
  if (result.status !== 0) {
    console.error(`[test:api] database/scripts/${script} failed (exit ${result.status}).`);
    process.exit(1);
  }
}
console.log(`[test:api] Test database ready: ${TEST_DB}`);

// Seed-state checks run first, BEFORE any test adds departments, patients or staff.
const healthFile = 'tests/health.test.js';
if (fs.existsSync(path.join(BACKEND_DIR, healthFile))) {
  console.log('[test:api] Running seed-state health tests...');
  const health = run(process.execPath, ['--test', healthFile], { cwd: BACKEND_DIR });
  if (health.status !== 0) {
    console.error(`[test:api] ${healthFile} failed (exit ${health.status}).`);
    process.exit(health.status ?? 1);
  }
}

const testFiles = [
  'tests/api/01-auth.test.js',
  'tests/api/02-rbac.test.js',
  'tests/api/03-patients.test.js',
  'tests/api/04-departments-doctors.test.js',
  'tests/api/05-appointments.test.js',
  'tests/api/06-queue.test.js',
  'tests/api/07-engine-recovery.test.js',
  'tests/api/08-dsa-analytics-reports.test.js',
  'tests/api/09-public-realtime.test.js',
  'tests/api/10-concurrency.test.js',
].filter((file) => fs.existsSync(path.join(BACKEND_DIR, file)));

const result = run(process.execPath, ['--test', '--test-concurrency=1', ...testFiles], { cwd: BACKEND_DIR });
process.exit(result.status ?? 1);
