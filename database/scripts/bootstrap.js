#!/usr/bin/env node
// ----------------------------------------------------------------------------
// MediQueue - clean database bootstrap (no fictional demo data)
//
// Safe mode (default, used on deployment/container startup):
//   - Ensures required reference rows exist: roles, priority_levels,
//     app_settings, sequence_counters (ARRIVAL_SEQUENCE).
//   - Creates ONE initial ADMIN account only when the users table is empty.
//   - Never deletes or overwrites existing operational data.
//
// Clean reset mode (--clear-demo):
//   - Truncates all operational and demo tables (patients, doctors, departments,
//     appointments, visits, queue entries, history, records, notifications,
//     audit logs, bearer tokens, non-admin/demo users).
//   - Re-inserts only required reference rows and one initial ADMIN account.
//   - Resets ARRIVAL_SEQUENCE to 0.
//
// Usage:
//   npm run db:bootstrap
//   node database/scripts/bootstrap.js --clear-demo
//
// Admin account env vars (optional except password when users table is empty):
//   INITIAL_ADMIN_NAME      (default: System Administrator)
//   INITIAL_ADMIN_EMAIL     (default: admin@mediqueue.test)
//   INITIAL_ADMIN_PASSWORD  (falls back to SEED_DEMO_PASSWORD; required if no users exist)
// ----------------------------------------------------------------------------
import bcrypt from 'bcryptjs';
import { createAppConnection, describeTarget, explainError } from './lib.js';

const CLEAR_DEMO = process.argv.includes('--clear-demo');
const ADMIN_NAME = process.env.INITIAL_ADMIN_NAME || 'System Administrator';
const ADMIN_EMAIL = (process.env.INITIAL_ADMIN_EMAIL || 'admin@mediqueue.test').trim().toLowerCase();
const ADMIN_PASSWORD = process.env.INITIAL_ADMIN_PASSWORD || process.env.SEED_DEMO_PASSWORD || '';
const BCRYPT_ROUNDS = Number(process.env.BCRYPT_ROUNDS || 10);

const ROLES = [
  ['ADMIN', 'Hospital administrator with full operational management access'],
  ['PATIENT', 'Patient self-service portal (own appointments, tokens, queue tracking and released records)'],
];

const PRIORITY_LEVELS = [
  [1, 'Routine', '#6c757d', 'Routine visit. No stated urgency.', 120],
  [2, 'Low', '#0d6efd', 'Mild concern. Can safely wait longer.', 60],
  [3, 'Moderate', '#ffc107', 'Needs attention within the current session.', 30],
  [4, 'High', '#fd7e14', 'Should be seen soon.', 15],
  [5, 'Critical', '#dc3545', 'Immediate attention required.', 0],
];

const SETTINGS = [
  ['hospital_name', 'MediQueue Hospital', 'Display name shown on the homepage, portals and public token display'],
  ['hospital_tagline', 'Priority-based outpatient queueing powered by C++17', 'Short descriptive line'],
  ['hospital_phone', '+1 (800) 555-0190', 'Main hospital reception contact number'],
  ['hospital_emergency_phone', '+1 (800) 555-0199', '24/7 emergency & triage desk phone number'],
  ['hospital_email', 'contact@mediqueue.example', 'General hospital support email'],
  ['hospital_address', '42 Wellness Avenue, Medical District', 'Hospital campus street address'],
  ['hospital_hours', 'Mon - Sat: 8:00 AM - 8:00 PM (Emergency 24/7)', 'Outpatient visiting hours'],
  ['prototype_notice', 'Academic prototype using fictional data only. Not for real clinical use.', 'Notice shown across the application'],
  ['token_display_refresh_seconds', '10', 'Polling interval for public displays when sockets are unavailable'],
  ['default_slot_minutes', '15', 'Default appointment slot length'],
  ['demo_mode', 'false', 'Marks whether demo data mode is enabled'],
];

const TRUNCATE_TABLES = [
  'sessions',
  'auth_tokens',
  'audit_logs',
  'notifications',
  'medical_records',
  'priority_change_history',
  'queue_entries',
  'visits',
  'appointments',
  'doctor_schedules',
  'doctors',
  'patients',
  'users',
  'app_settings',
  'sequence_counters',
  'departments',
  'priority_levels',
  'roles',
];

async function main() {
  console.log(`[db:bootstrap] Target: ${describeTarget()} (mode: ${CLEAR_DEMO ? 'clear-demo' : 'safe'})`);
  const conn = await createAppConnection();

  try {
    if (CLEAR_DEMO) {
      await conn.query('SET FOREIGN_KEY_CHECKS = 0');
      for (const table of TRUNCATE_TABLES) {
        await conn.query(`TRUNCATE TABLE \`${table}\``);
      }
      await conn.query('SET FOREIGN_KEY_CHECKS = 1');
      console.log('[db:bootstrap] Cleared all demo and operational tables.');
    }

    await conn.beginTransaction();

    for (const [name, description] of ROLES) {
      await conn.execute(
        'INSERT IGNORE INTO roles (name, description) VALUES (?, ?)',
        [name, description]
      );
    }

    for (const [level, name, color, description, target] of PRIORITY_LEVELS) {
      await conn.execute(
        `INSERT IGNORE INTO priority_levels (level, name, color, description, target_wait_minutes)
         VALUES (?, ?, ?, ?, ?)`,
        [level, name, color, description, target]
      );
    }

    const [roleRows] = await conn.execute("SELECT id FROM roles WHERE name = 'ADMIN' LIMIT 1");
    if (roleRows.length === 0) throw new Error('ADMIN role missing after bootstrap.');
    const adminRoleId = roleRows[0].id;

    let adminCreated = false;
    let adminId = null;
    const [userCountRows] = await conn.execute('SELECT COUNT(*) AS total FROM users');
    if (Number(userCountRows[0].total) === 0) {
      if (!ADMIN_PASSWORD) {
        throw new Error('INITIAL_ADMIN_PASSWORD (or SEED_DEMO_PASSWORD) must be set when creating the initial ADMIN account.');
      }
      const passwordHash = await bcrypt.hash(ADMIN_PASSWORD, BCRYPT_ROUNDS);
      const [inserted] = await conn.execute(
        `INSERT INTO users (role_id, full_name, email, password_hash, is_active)
         VALUES (?, ?, ?, ?, 1)`,
        [adminRoleId, ADMIN_NAME, ADMIN_EMAIL, passwordHash]
      );
      adminId = inserted.insertId;
      adminCreated = true;
    } else {
      const [existingAdmin] = await conn.execute(
        'SELECT id FROM users WHERE role_id = ? ORDER BY id ASC LIMIT 1',
        [adminRoleId]
      );
      adminId = existingAdmin[0]?.id ?? null;
    }

    for (const [key, value, description] of SETTINGS) {
      await conn.execute(
        `INSERT IGNORE INTO app_settings (setting_key, setting_value, description, updated_by)
         VALUES (?, ?, ?, ?)`,
        [key, value, description, adminId]
      );
    }

    await conn.execute(
      `INSERT IGNORE INTO sequence_counters (name, current_value) VALUES ('ARRIVAL_SEQUENCE', 0)`
    );

    await conn.commit();

    const [counts] = await conn.query(`
      SELECT
        (SELECT COUNT(*) FROM roles) AS roles,
        (SELECT COUNT(*) FROM priority_levels) AS priority_levels,
        (SELECT COUNT(*) FROM users) AS users,
        (SELECT COUNT(*) FROM departments) AS departments,
        (SELECT COUNT(*) FROM doctors) AS doctors,
        (SELECT COUNT(*) FROM patients) AS patients,
        (SELECT COUNT(*) FROM appointments) AS appointments,
        (SELECT COUNT(*) FROM visits) AS visits,
        (SELECT COUNT(*) FROM queue_entries) AS queue_entries,
        (SELECT COUNT(*) FROM medical_records) AS medical_records,
        (SELECT COUNT(*) FROM auth_tokens) AS auth_tokens
    `);
    console.log('[db:bootstrap] Done. Row counts:');
    console.table(counts[0]);
    if (adminCreated) {
      console.log(`[db:bootstrap] Initial ADMIN account created: ${ADMIN_EMAIL}`);
      console.log('[db:bootstrap] Change the admin password after first sign-in.');
    } else {
      console.log('[db:bootstrap] Existing users found — kept intact.');
    }
  } catch (err) {
    try { await conn.rollback(); } catch { /* ignore */ }
    console.error(`[db:bootstrap] FAILED: ${explainError(err)}`);
    process.exitCode = 1;
  } finally {
    await conn.end().catch(() => {});
  }
}

main();
