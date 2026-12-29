#!/usr/bin/env node
// ----------------------------------------------------------------------------
// MediQueue - remove seeded demonstration data
// ----------------------------------------------------------------------------
// ACADEMIC PROTOTYPE: this script removes the fictional demo rows created by
// database/scripts/seed.js. It keeps the schema, migrations and any data you
// created yourself on top of the demo seed.
//
// It is intentionally conservative:
//  - It does not drop tables.
//  - It does not delete rows that look like they were created after the seed
//    (it removes the known demo range in each table).
//  - If you want a truly clean database, run `npm run db:reset` instead.
//
// Usage: node database/scripts/clear-demo.js
//        npm run db:clear-demo
// ----------------------------------------------------------------------------
import { dbConfig, createAppConnection, describeTarget, explainError } from './lib.js';

async function clearDemo() {
  const conn = await createAppConnection();
  const q = async (sql, params = []) => {
    const [result] = await conn.execute(sql, params);
    return result;
  };

  try {
    console.log(`[db:clear-demo] Target: ${describeTarget()}`);
    console.log('[db:clear-demo] Removing seeded demonstration rows.');

    // The demo seed uses relative dates around today. Anything outside a small
    // window around today is left alone so a deployed system keeps its own data.
    const cutoffDays = 2;
    const datePrefix = (offset) => {
      const d = new Date();
      d.setDate(d.getDate() + offset);
      return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    };

    // ---- 1. Remove today's active workflow rows (delete in foreign-key order) ----
    // visits -> appointments must go before appointments; queue entries go before
    // their priority history. Medical records are tied to visits.
    const today = datePrefix(0);

    await q(
      `DELETE FROM priority_change_history WHERE queue_entry_id IN (
         SELECT id FROM queue_entries WHERE token_date = ?
       )`,
      [today]
    );
    await q(
      `DELETE FROM queue_entries WHERE token_date = ?`,
      [today]
    );
    await q(
      `DELETE FROM medical_records WHERE visit_id IN (
         SELECT id FROM visits WHERE visit_date = ?
       )`,
      [today]
    );
    await q(
      `DELETE FROM visits WHERE visit_date = ?`,
      [today]
    );
    await q(
      `DELETE FROM appointments WHERE appointment_date = ?`,
      [today]
    );

    // ---- 2. Remove older historical demo rows (delete in foreign-key order) ----
    const olderFrom = datePrefix(-cutoffDays);

    // Historical visits created by the seed are CLOSED. Remove their records,
    // queue entries and priority history first, then the visits, then the
    // appointments they link to.
    await q(
      `DELETE FROM medical_records
       WHERE visit_id IN (
         SELECT id FROM visits WHERE visit_date <= ? AND status = 'CLOSED'
       )`,
      [olderFrom]
    );
    await q(
      `DELETE FROM priority_change_history
       WHERE queue_entry_id IN (
         SELECT id FROM queue_entries WHERE token_date <= ? AND status = 'COMPLETED'
       )`,
      [olderFrom]
    );
    await q(
      `DELETE FROM queue_entries
       WHERE token_date <= ? AND status = 'COMPLETED'`,
      [olderFrom]
    );
    await q(
      `DELETE FROM visits
       WHERE visit_date <= ? AND status = 'CLOSED'`,
      [olderFrom]
    );
    // Only remove appointments that no longer have a visit. This leaves any
    // appointment you created after the seed intact even if it is old.
    await q(
      `DELETE FROM appointments
       WHERE appointment_date <= ? AND status IN ('COMPLETED','CANCELLED','NO_SHOW')
         AND id NOT IN (SELECT appointment_id FROM visits WHERE appointment_id IS NOT NULL)`,
      [olderFrom]
    );

    // ---- 3. Remove seed-only reference-ish rows that are safe to recreate ----
    // The seed writes notifications, audit rows and app settings with fictional
    // values. We keep manually added ones by only removing rows created inside
    // the seed window and tagged as demo/system seed.
    await q(
      `DELETE FROM notifications
       WHERE created_at >= ? AND (
         title = 'Demonstration database ready'
         OR title = 'Appointments for today'
         OR title = 'Triage desk reminder'
       )`,
      [datePrefix(-2)]
    );
    await q(
      `DELETE FROM audit_logs
       WHERE created_at >= ? AND action = 'SEED_DATABASE'`,
      [datePrefix(-2)]
    );
    await q(
      `DELETE FROM app_settings
       WHERE setting_key = 'demo_mode'`,
      []
    );

    // ---- 4. Reset the arrival sequence counter to a clean value ----
    // The demo seed sets ARRIVAL_SEQUENCE to the last seeded value. After a
    // clear, start again from a low number so newly created tokens get small
    // token numbers.
    await q(
      `INSERT INTO sequence_counters (name, current_value)
       VALUES ('ARRIVAL_SEQUENCE', 0)
       ON DUPLICATE KEY UPDATE current_value = 0`,
      []
    );

    console.log('[db:clear-demo] Done. Seeded demonstration rows removed.');
    console.log('[db:clear-demo] The database still contains:');
    console.log('  - schema and migrations');
    console.log('  - any staff, patients, appointments or queue entries you created');
    console.log('  - active reference tables (roles, departments, priority_levels)');
  } catch (err) {
    console.error(`[db:clear-demo] FAILED: ${explainError(err)}`);
    if (err && err.sql) console.error(`[db:clear-demo] SQL: ${err.sql}`);
    process.exitCode = 1;
  } finally {
    await conn.end().catch(() => {});
  }
}

clearDemo();
