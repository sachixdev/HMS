// ============================================================================
// MediQueue Phase 1 - MySQL schema, constraint and seed verification tests
// Requires an initialised and seeded database (npm run db:reset).
// Every write test runs inside a transaction that is rolled back, or cleans up
// its own rows afterwards, so the seeded demo data stays intact.
// ============================================================================
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import { createAppConnection } from '../../database/scripts/lib.js';

const EXPECTED_TABLES = [
  'app_settings', 'appointments', 'audit_logs', 'departments', 'doctor_schedules', 'doctors',
  'medical_records', 'notifications', 'patients', 'priority_change_history', 'priority_levels',
  'queue_entries', 'roles', 'sequence_counters', 'users', 'visits', 'auth_tokens',
];

let conn;
let adminUserId;
const deptId = {};

const rid = () => crypto.randomBytes(4).toString('hex').toUpperCase();

before(async () => {
  conn = await createAppConnection();
  const [[admin]] = await conn.execute(
    `SELECT u.id FROM users u JOIN roles r ON r.id = u.role_id WHERE r.name = 'ADMIN' ORDER BY u.id LIMIT 1`
  );
  adminUserId = admin.id;
  const [depts] = await conn.execute('SELECT id, code FROM departments');
  for (const d of depts) deptId[d.code] = d.id;
});

after(async () => {
  await conn?.end();
});

const q = async (sql, params = []) => (await conn.execute(sql, params))[0];

/** Run write checks on a separate connection and always roll back. */
async function withRollback(work) {
  const c = await createAppConnection();
  try {
    await c.beginTransaction();
    return await work(c);
  } catch (err) {
    try { await c.rollback(); } catch { /* ignore */ }
    throw err;
  } finally {
    await c.end();
  }
}

async function expectMySqlError(promise, expectedCode, label) {
  let caught = null;
  try {
    await promise;
  } catch (err) {
    caught = err;
  }
  assert.ok(caught, `Expected MySQL error ${expectedCode}: ${label} (statement unexpectedly succeeded)`);
  assert.equal(caught.code, expectedCode, `${label}: expected ${expectedCode}, got ${caught.code} (${caught.message})`);
}

async function today(c) {
  const [[row]] = await c.execute('SELECT CURDATE() AS d');
  return row.d;
}

async function makeTestIdentity(c, tag) {
  const patientCode = `PT-T${tag}`;
  const visitCode = `VIS-T${tag}`;
  const [p] = await c.execute(
    `INSERT INTO patients (patient_code, full_name, date_of_birth, gender, phone, created_by)
     VALUES (?, ?, '1990-01-01', 'OTHER', '+91-90000-99999', ?)`,
    [patientCode, `Automated Test Patient ${tag}`, adminUserId]
  );
  const [v] = await c.execute(
    `INSERT INTO visits (visit_code, patient_id, visit_date, chief_complaint, status, created_by)
     VALUES (?, ?, CURDATE(), 'Automated DB verification visit', 'OPEN', ?)`,
    [visitCode, p.insertId, adminUserId]
  );
  return { patientId: p.insertId, visitId: v.insertId, patientCode, visitCode };
}

async function nextTokenNo(c, departmentId, dateStr) {
  const [[row]] = await c.execute(
    'SELECT COALESCE(MAX(token_number), 0) + 1 AS n FROM queue_entries WHERE department_id = ? AND token_date = ?',
    [departmentId, dateStr]
  );
  return Number(row.n);
}

/** Transaction-safe arrival allocation: increments the persistent counter row. */
async function nextArrival(c) {
  await c.execute("UPDATE sequence_counters SET current_value = current_value + 1 WHERE name = 'ARRIVAL_SEQUENCE'");
  const [[row]] = await c.execute("SELECT current_value FROM sequence_counters WHERE name = 'ARRIVAL_SEQUENCE'");
  return Number(row.current_value);
}

async function insertQueueRow(c, { tokenId, visitId, departmentId, dateStr, priority = 2, status = 'WAITING', arrival, tokenNo }) {
  const [r] = await c.execute(
    `INSERT INTO queue_entries
       (token_id, token_number, token_date, visit_id, department_id, priority_level, arrival_sequence, status,
        check_in_time, priority_reason, priority_set_by, created_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, NOW(), 'Automated DB verification', ?, ?)`,
    [tokenId, tokenNo, dateStr, visitId, departmentId, priority, arrival, status, adminUserId, adminUserId]
  );
  return r.insertId;
}

/** Remove rows created by committed tests and restore the arrival counter. */
async function cleanupRows({ tokenIds = [], appointmentCodes = [], visitCodes = [], patientCodes = [], arrivalCounter }) {
  const c = await createAppConnection();
  try {
    await c.beginTransaction();
    for (const tokenId of tokenIds) {
      const [[row]] = await c.execute('SELECT id FROM queue_entries WHERE token_id = ?', [tokenId]);
      if (row) {
        await c.execute('DELETE FROM priority_change_history WHERE queue_entry_id = ?', [row.id]);
        await c.execute('DELETE FROM queue_entries WHERE id = ?', [row.id]);
      }
    }
    for (const code of appointmentCodes) await c.execute('DELETE FROM appointments WHERE appointment_code = ?', [code]);
    for (const code of visitCodes) await c.execute('DELETE FROM visits WHERE visit_code = ?', [code]);
    for (const code of patientCodes) await c.execute('DELETE FROM patients WHERE patient_code = ?', [code]);
    if (arrivalCounter !== undefined) {
      await c.execute("UPDATE sequence_counters SET current_value = ? WHERE name = 'ARRIVAL_SEQUENCE'", [arrivalCounter]);
    }
    await c.commit();
  } finally {
    await c.end();
  }
}

// ---------------------------------------------------------------------------
// 1. Schema
// ---------------------------------------------------------------------------
test('schema: all 16 Phase 1 tables exist with InnoDB and utf8mb4', async () => {
  const rows = await q(
    `SELECT table_name AS name, engine AS engine, table_collation AS collation
       FROM information_schema.tables
      WHERE table_schema = DATABASE() AND table_type = 'BASE TABLE'`
  );
  const byName = new Map(rows.map((r) => [r.name, r]));
  for (const table of EXPECTED_TABLES) {
    assert.ok(byName.has(table), `Missing table: ${table}`);
    assert.equal(byName.get(table).engine, 'InnoDB', `${table} must use InnoDB`);
    assert.ok(String(byName.get(table).collation).startsWith('utf8mb4'), `${table} must use utf8mb4`);
  }
});

test('schema: queue_entries has every required column and the expected status enum', async () => {
  const cols = await q(
    `SELECT column_name AS name, column_type AS type, is_nullable AS nullable, column_default AS dflt
       FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'queue_entries'`
  );
  const names = cols.map((c) => c.name);
  for (const required of [
    'id', 'token_id', 'token_number', 'token_date', 'visit_id', 'department_id', 'priority_level',
    'arrival_sequence', 'status', 'check_in_time', 'called_time', 'consultation_start_time',
    'completion_time', 'assigned_doctor_id', 'priority_reason', 'priority_set_by', 'transferred_to_entry_id',
  ]) {
    assert.ok(names.includes(required), `queue_entries is missing column ${required}`);
  }
  const status = cols.find((c) => c.name === 'status');
  assert.equal(
    status.type,
    "enum('WAITING','CALLED','IN_CONSULTATION','COMPLETED','CANCELLED','TRANSFERRED')"
  );
  const completion = cols.find((c) => c.name === 'completion_time');
  assert.equal(completion.nullable, 'YES');
});

// ---------------------------------------------------------------------------
// 2. Seed data
// ---------------------------------------------------------------------------
test('seed: reference data and demo volumes match the specification', async () => {
  const [[roles]] = await conn.execute(`SELECT COUNT(*) AS c FROM roles`);
  assert.equal(Number(roles.c), 4);
  const roleNames = (await q('SELECT name FROM roles ORDER BY name')).map((r) => r.name);
  assert.deepEqual(roleNames, ['ADMIN', 'DOCTOR', 'NURSE', 'RECEPTIONIST']);

  const levels = await q('SELECT level, name FROM priority_levels ORDER BY level DESC');
  assert.deepEqual(levels.map((l) => l.level), [5, 4, 3, 2, 1]);
  assert.deepEqual(levels.map((l) => l.name), ['Critical', 'High', 'Moderate', 'Low', 'Routine']);

  const counts = await q(`SELECT
      (SELECT COUNT(*) FROM departments) AS departments,
      (SELECT COUNT(*) FROM doctors) AS doctors,
      (SELECT COUNT(*) FROM users) AS users,
      (SELECT COUNT(*) FROM patients) AS patients,
      (SELECT COUNT(*) FROM doctor_schedules) AS schedules,
      (SELECT COUNT(*) FROM appointments) AS appointments,
      (SELECT COUNT(*) FROM visits) AS visits,
      (SELECT COUNT(*) FROM queue_entries) AS queueEntries,
      (SELECT COUNT(*) FROM priority_change_history) AS priorityChanges,
      (SELECT COUNT(*) FROM medical_records) AS medicalRecords,
      (SELECT COUNT(*) FROM notifications) AS notifications,
      (SELECT COUNT(*) FROM audit_logs) AS auditLogs`);
  const c = Object.fromEntries(Object.entries(counts[0]).map(([k, v]) => [k, Number(v)]));
  assert.equal(c.departments, 6);
  assert.equal(c.doctors, 12);
  assert.equal(c.users, 17); // 1 admin + 2 receptionists + 2 nurses + 12 doctors
  assert.equal(c.patients, 30);
  assert.ok(c.schedules >= 60, `expected >= 60 schedules, got ${c.schedules}`);
  assert.ok(c.appointments >= 40, `expected >= 40 appointments, got ${c.appointments}`);
  assert.ok(c.visits >= 30, `expected >= 30 visits, got ${c.visits}`);
  assert.ok(c.queueEntries >= 45, `expected >= 45 queue entries, got ${c.queueEntries}`);
  assert.ok(c.priorityChanges >= c.queueEntries, 'every queue entry must have at least one history row');
  assert.ok(c.medicalRecords >= 30, `expected >= 30 medical records, got ${c.medicalRecords}`);
  assert.ok(c.notifications > 0 && c.auditLogs > 0);

  const appt = await q('SELECT status, COUNT(*) AS c FROM appointments GROUP BY status');
  const apptByStatus = Object.fromEntries(appt.map((r) => [r.status, Number(r.c)]));
  for (const s of ['BOOKED', 'CHECKED_IN', 'COMPLETED', 'CANCELLED']) {
    assert.ok((apptByStatus[s] ?? 0) > 0, `expected seeded appointments with status ${s}`);
  }
});

test('seed: every stored password is a bcrypt hash that verifies the demo password', async () => {
  const users = await q('SELECT email, password_hash FROM users');
  assert.equal(users.length, 17);
  for (const user of users) {
    assert.match(user.password_hash, /^\$2[aby]\$\d{2}\$[./A-Za-z0-9]{53}$/, `bad hash format for ${user.email}`);
    assert.notEqual(user.password_hash, 'MediQueue@123');
  }
  const admin = users.find((u) => u.email === 'admin@mediqueue.test');
  assert.ok(admin, 'demo admin account missing');
  assert.equal(await bcrypt.compare('MediQueue@123', admin.password_hash), true);
  assert.equal(await bcrypt.compare('definitely-wrong', admin.password_hash), false);
});

test('queue seed: tokens, arrival sequences, statuses and audit fields are consistent', async () => {
  const byStatus = Object.fromEntries(
    (await q('SELECT status, COUNT(*) AS c FROM queue_entries GROUP BY status')).map((r) => [r.status, Number(r.c)])
  );
  for (const status of Object.keys(byStatus)) {
    assert.ok(['WAITING', 'CALLED', 'IN_CONSULTATION', 'COMPLETED', 'CANCELLED', 'TRANSFERRED'].includes(status));
  }
  assert.ok((byStatus.WAITING ?? 0) >= 12, 'expected at least 12 waiting patients today');
  assert.ok((byStatus.CALLED ?? 0) >= 1, 'expected a CALLED demo patient');
  assert.ok((byStatus.IN_CONSULTATION ?? 0) >= 1, 'expected an IN_CONSULTATION demo patient');
  assert.ok((byStatus.COMPLETED ?? 0) >= 20, 'expected historical completed consultations');

  const [[stats]] = await conn.execute(`SELECT COUNT(*) AS total,
      COUNT(DISTINCT token_id) AS tokens,
      COUNT(DISTINCT arrival_sequence) AS arrivals,
      MIN(arrival_sequence) AS minSeq,
      MAX(arrival_sequence) AS maxSeq
    FROM queue_entries`);
  assert.equal(Number(stats.tokens), Number(stats.total), 'token_id must be unique');
  assert.equal(Number(stats.arrivals), Number(stats.total), 'arrival_sequence must be unique');
  assert.equal(Number(stats.minSeq), 1);
  assert.equal(Number(stats.maxSeq), Number(stats.total), 'arrival sequence must be gap-free in the seeded set');

  const [[counter]] = await conn.execute("SELECT current_value FROM sequence_counters WHERE name = 'ARRIVAL_SEQUENCE'");
  assert.equal(Number(counter.current_value), Number(stats.maxSeq), 'persistent counter must match the max arrival sequence');

  const badTokens = await q(
    "SELECT token_id FROM queue_entries WHERE token_id NOT REGEXP '^[A-Z]{2,8}-[0-9]{8}-[0-9]{3}$'"
  );
  assert.deepEqual(badTokens, [], 'token_id format must be <DEPT>-<YYYYMMDD>-<NNN>');

  const [[audit]] = await conn.execute(`SELECT
      SUM(priority_set_by IS NULL) AS noSetter,
      SUM(priority_reason IS NULL) AS noReason,
      SUM(status IN ('CALLED','IN_CONSULTATION','COMPLETED') AND assigned_doctor_id IS NULL) AS noDoctor
    FROM queue_entries`);
  assert.equal(Number(audit.noSetter), 0, 'every entry needs priority_set_by');
  assert.equal(Number(audit.noReason), 0, 'every entry needs priority_reason');
  assert.equal(Number(audit.noDoctor), 0, 'called / in-consultation / completed entries need a doctor');

  // Emergency demo: a Critical (5) patient checked in AFTER lower-priority patients in Cardiology.
  const [cardWaiting] = await conn.execute(
    `SELECT token_id, priority_level, arrival_sequence FROM queue_entries
      WHERE department_id = ? AND status = 'WAITING' ORDER BY arrival_sequence`,
    [deptId.CARD]
  );
  assert.ok(cardWaiting.some((e) => e.priority_level === 5), 'Cardiology must contain a Critical waiting patient');
  const critical = cardWaiting.find((e) => e.priority_level === 5);
  assert.ok(cardWaiting.some((e) => e.arrival_sequence < critical.arrival_sequence && e.priority_level < 5));
});

test('queue seed: FIFO order holds for equal priorities on the same day', async () => {
  const rows = await q(
    `SELECT department_id, priority_level, arrival_sequence, check_in_time
       FROM queue_entries WHERE token_date = CURDATE() ORDER BY department_id, priority_level DESC, arrival_sequence`
  );
  const seen = new Map();
  for (const row of rows) {
    const key = `${row.department_id}:${row.priority_level}`;
    if (seen.has(key)) {
      assert.ok(row.arrival_sequence > seen.get(key), 'equal priorities must have increasing arrival sequence');
    }
    seen.set(key, row.arrival_sequence);
  }
});

// ---------------------------------------------------------------------------
// 3. Referential integrity and CHECK constraints
// ---------------------------------------------------------------------------
test('constraints: foreign keys reject unknown references', async () => {
  await withRollback(async (c) => {
    await expectMySqlError(
      c.execute(
        `INSERT INTO doctors (user_id, department_id, specialization, license_number)
         VALUES (?, 9999, 'Test', ?)`,
        [adminUserId, `MQ-TEST-${rid()}`]
      ),
      'ER_NO_REFERENCED_ROW_2',
      'doctor with unknown department'
    );
    await expectMySqlError(
      c.execute(
        `INSERT INTO patients (patient_code, full_name, date_of_birth, gender, phone, created_by)
         VALUES (?, 'FK Test', '1990-01-01', 'OTHER', '+91-90000-99999', 99999999)`,
        [`PT-FK${rid()}`]
      ),
      'ER_NO_REFERENCED_ROW_2',
      'patient with unknown creator'
    );
    await expectMySqlError(
      c.execute(
        `INSERT INTO audit_logs (user_id, action, entity_type) VALUES (99999999, 'TEST', 'TEST')`
      ),
      'ER_NO_REFERENCED_ROW_2',
      'audit log with unknown user'
    );
  });
});

test('constraints: CHECK constraints reject invalid values', async () => {
  await withRollback(async (c) => {
    await expectMySqlError(
      c.execute(`INSERT INTO priority_levels (level, name, color, description) VALUES (9, 'Impossible', '#000000', 'Test')`),
      'ER_CHECK_CONSTRAINT_VIOLATED',
      'priority level outside 1..5'
    );
    await expectMySqlError(
      c.execute(
        `INSERT INTO doctor_schedules (doctor_id, day_of_week, start_time, end_time)
         SELECT id, 1, '12:00:00', '11:00:00' FROM doctors LIMIT 1`
      ),
      'ER_CHECK_CONSTRAINT_VIOLATED',
      'schedule with end_time <= start_time'
    );
    await expectMySqlError(
      c.execute(
        `INSERT INTO patients (patient_code, full_name, date_of_birth, gender, phone)
         VALUES (?, 'Too Old', '1899-12-31', 'OTHER', '+91-90000-99999')`,
        [`PT-DOB${rid()}`]
      ),
      'ER_CHECK_CONSTRAINT_VIOLATED',
      'date of birth out of range'
    );
    await expectMySqlError(
      c.execute(
        `INSERT INTO priority_change_history (queue_entry_id, previous_priority, new_priority, change_type, reason, changed_by)
         SELECT id, 1, 2, 'ESCALATION', ' x ', ? FROM queue_entries ORDER BY id LIMIT 1`,
        [adminUserId]
      ),
      'ER_CHECK_CONSTRAINT_VIOLATED',
      'priority change reason shorter than 5 characters'
    );
    await expectMySqlError(
      c.execute(
        `INSERT INTO priority_change_history (queue_entry_id, previous_priority, new_priority, change_type, reason, changed_by)
         SELECT id, 2, 2, 'ESCALATION', 'No actual change made', ? FROM queue_entries ORDER BY id LIMIT 1`,
        [adminUserId]
      ),
      'ER_CHECK_CONSTRAINT_VIOLATED',
      'previous priority equal to new priority'
    );
    await expectMySqlError(
      c.execute(
        `INSERT INTO priority_change_history (queue_entry_id, previous_priority, new_priority, change_type, reason, changed_by)
         SELECT id, 1, 3, 'ESCALATION', 'Missing changer user', 99999999 FROM queue_entries ORDER BY id LIMIT 1`
      ),
      'ER_NO_REFERENCED_ROW_2',
      'priority change without a valid authorised user'
    );
  });
});

test('constraints: UNIQUE keys reject duplicate patient code and duplicate email', async () => {
  await withRollback(async (c) => {
    await expectMySqlError(
      c.execute(
        `INSERT INTO patients (patient_code, full_name, date_of_birth, gender, phone)
         VALUES ('PT-000001', 'Duplicate Code', '1990-01-01', 'OTHER', '+91-90000-99999')`
      ),
      'ER_DUP_ENTRY',
      'duplicate patient_code'
    );
    await expectMySqlError(
      c.execute(
        `INSERT INTO users (role_id, full_name, email, password_hash)
         VALUES ((SELECT id FROM roles WHERE name = 'NURSE'), 'Duplicate Email', 'admin@mediqueue.test', '$2b$10$abcdefghijklmnopqrstuv')`
      ),
      'ER_DUP_ENTRY',
      'duplicate user email'
    );
  });
});

// ---------------------------------------------------------------------------
// 4. Queue duplicate prevention and token uniqueness
// ---------------------------------------------------------------------------
test('queue: a duplicate active entry for the same visit and department is blocked, and allowed after completion', async () => {
  await withRollback(async (c) => {
    const [[active]] = await c.execute(
      "SELECT * FROM queue_entries WHERE status = 'WAITING' ORDER BY id LIMIT 1"
    );
    const dateStr = await today(c);
    const nextNo = await nextTokenNo(c, active.department_id, active.token_date);
    const [[{ nextSeq }]] = await c.execute('SELECT COALESCE(MAX(arrival_sequence), 0) + 1 AS nextSeq FROM queue_entries');
    const base = {
      visitId: active.visit_id,
      departmentId: active.department_id,
      dateStr: active.token_date,
      arrival: Number(nextSeq),
    };

    // 1) Second active entry for the same visit + department -> blocked by uq_queue_active_scope.
    await expectMySqlError(
      insertQueueRow(c, { ...base, tokenId: `TKT-${rid()}-A`, tokenNo: nextNo }),
      'ER_DUP_ENTRY',
      'duplicate active queue entry (WAITING)'
    );

    // 2) Finish the existing entry; the same visit may now enter the department again.
    await c.execute(
      "UPDATE queue_entries SET status = 'COMPLETED', completion_time = NOW() WHERE id = ?",
      [active.id]
    );
    await insertQueueRow(c, { ...base, tokenId: `TKT-${rid()}-B`, tokenNo: nextNo + 1 });

    // 3) And the new active entry blocks a third one.
    await expectMySqlError(
      insertQueueRow(c, { ...base, tokenId: `TKT-${rid()}-C`, tokenNo: nextNo + 2, arrival: Number(nextSeq) + 1 }),
      'ER_DUP_ENTRY',
      'second active entry after re-check-in'
    );

    // 4) CALLED and IN_CONSULTATION also count as active.
    await c.execute("UPDATE queue_entries SET status = 'CALLED' WHERE token_id LIKE 'TKT-%' AND visit_id = ? AND department_id = ? ORDER BY id DESC LIMIT 1", [active.visit_id, active.department_id]);
    await expectMySqlError(
      insertQueueRow(c, { ...base, tokenId: `TKT-${rid()}-D`, tokenNo: nextNo + 3, arrival: Number(nextSeq) + 2 }),
      'ER_DUP_ENTRY',
      'active entry while another is CALLED'
    );
  });
});

test('queue: duplicate token number within a department and day is rejected', async () => {
  await withRollback(async (c) => {
    const [[existing]] = await c.execute(
      "SELECT department_id, token_date, token_number FROM queue_entries WHERE status = 'COMPLETED' ORDER BY id LIMIT 1"
    );
    const identity = await makeTestIdentity(c, rid());
    const [[{ nextSeq }]] = await c.execute('SELECT COALESCE(MAX(arrival_sequence), 0) + 1 AS nextSeq FROM queue_entries');
    await expectMySqlError(
      insertQueueRow(c, {
        tokenId: `TKT-${rid()}-E`,
        visitId: identity.visitId,
        departmentId: existing.department_id,
        dateStr: existing.token_date,
        tokenNo: existing.token_number,
        arrival: Number(nextSeq),
      }),
      'ER_DUP_ENTRY',
      'duplicate (department, date, token_number)'
    );
  });
});

test('queue: a visit may hold active entries in two different departments', async () => {
  await withRollback(async (c) => {
    const identity = await makeTestIdentity(c, rid());
    const dateStr = await today(c);
    const [[{ nextSeq: s1 }]] = await c.execute('SELECT COALESCE(MAX(arrival_sequence), 0) + 1 AS nextSeq FROM queue_entries');
    const nCard = await nextTokenNo(c, deptId.CARD, dateStr);
    const nOrth = await nextTokenNo(c, deptId.ORTH, dateStr);
    await insertQueueRow(c, { tokenId: `TKT-${rid()}-F`, visitId: identity.visitId, departmentId: deptId.CARD, dateStr, tokenNo: nCard, arrival: Number(s1) });
    await insertQueueRow(c, { tokenId: `TKT-${rid()}-G`, visitId: identity.visitId, departmentId: deptId.ORTH, dateStr, tokenNo: nOrth, arrival: Number(s1) + 1 });
    const [[count]] = await c.execute('SELECT COUNT(*) AS c FROM queue_entries WHERE visit_id = ?', [identity.visitId]);
    assert.equal(Number(count.c), 2, 'multi-department visit entries are allowed');
  });
});

test('transactions: a failed duplicate insert rolls back the whole transaction', async () => {
  const c = await createAppConnection();
  const tag = rid();
  const tokenValid = `TKT-${tag}-V`;
  try {
    await c.beginTransaction();
    const [[active]] = await c.execute("SELECT visit_id, department_id, token_date FROM queue_entries WHERE status = 'WAITING' ORDER BY id LIMIT 1");
    const identity = await makeTestIdentity(c, tag);
    const [[{ nextSeq }]] = await c.execute('SELECT COALESCE(MAX(arrival_sequence), 0) + 1 AS nextSeq FROM queue_entries');
    const nextNo = await nextTokenNo(c, active.department_id, active.token_date);
    await insertQueueRow(c, {
      tokenId: tokenValid, visitId: identity.visitId, departmentId: deptId.ORTH,
      dateStr: active.token_date, tokenNo: nextNo, arrival: Number(nextSeq),
    });
    // Second statement in the same transaction fails (duplicate active entry).
    await expectMySqlError(
      insertQueueRow(c, {
        tokenId: `TKT-${tag}-W`, visitId: active.visit_id, departmentId: active.department_id,
        dateStr: active.token_date, tokenNo: nextNo + 1, arrival: Number(nextSeq) + 1,
      }),
      'ER_DUP_ENTRY',
      'duplicate active entry inside transaction'
    );
    await c.rollback();

    const [[check]] = await c.execute('SELECT COUNT(*) AS c FROM queue_entries WHERE token_id = ?', [tokenValid]);
    assert.equal(Number(check.c), 0, 'valid first insert must be rolled back with the failed transaction');
  } finally {
    try { await c.rollback(); } catch { /* ignore */ }
    await c.end();
  }
});

// ---------------------------------------------------------------------------
// 5. Appointments and visits
// ---------------------------------------------------------------------------
test('appointments: an active duplicate slot is blocked; a cancelled slot can be booked again', async () => {
  await withRollback(async (c) => {
    const [[appt]] = await c.execute(
      "SELECT * FROM appointments WHERE status = 'BOOKED' ORDER BY id LIMIT 1"
    );
    const insertSameSlot = (code) =>
      c.execute(
        `INSERT INTO appointments (appointment_code, patient_id, doctor_id, appointment_date, appointment_time, duration_minutes, reason, status, booked_by)
         VALUES (?, ?, ?, ?, ?, 15, 'Automated duplicate slot test', 'BOOKED', ?)`,
        [code, appt.patient_id, appt.doctor_id, appt.appointment_date, appt.appointment_time, adminUserId]
      );

    await expectMySqlError(insertSameSlot(`APT-TST-${rid()}`), 'ER_DUP_ENTRY', 'duplicate active appointment slot');

    // Cancel the existing appointment: its generated active_slot_key becomes NULL.
    await c.execute(
      "UPDATE appointments SET status = 'CANCELLED', cancelled_at = NOW(), cancelled_by = ?, cancellation_reason = 'Automated test' WHERE id = ?",
      [adminUserId, appt.id]
    );
    const code = `APT-TST-${rid()}`;
    await insertSameSlot(code);
    await expectMySqlError(insertSameSlot(`APT-TST-${rid()}`), 'ER_DUP_ENTRY', 'second active appointment on the freed slot');
    const [[check]] = await c.execute('SELECT COUNT(*) AS c FROM appointments WHERE appointment_code = ?', [code]);
    assert.equal(Number(check.c), 1);
  });
});

test('appointments: CHECK constraint requires cancelled_at for CANCELLED rows', async () => {
  await withRollback(async (c) => {
    const [[appt]] = await c.execute("SELECT * FROM appointments WHERE status = 'BOOKED' ORDER BY id LIMIT 1");
    await expectMySqlError(
      c.execute(
        `INSERT INTO appointments (appointment_code, patient_id, doctor_id, appointment_date, appointment_time, status, booked_by)
         VALUES (?, ?, ?, ?, '18:45:00', 'CANCELLED', ?)`,
        [`APT-TST-${rid()}`, appt.patient_id, appt.doctor_id, appt.appointment_date, adminUserId]
      ),
      'ER_CHECK_CONSTRAINT_VIOLATED',
      'CANCELLED appointment without cancelled_at'
    );
  });
});

test('visits: one appointment can be linked to at most one visit', async () => {
  await withRollback(async (c) => {
    const [[appt]] = await c.execute(
      "SELECT a.id, a.patient_id FROM appointments a JOIN visits v ON v.appointment_id = a.id LIMIT 1"
    );
    assert.ok(appt, 'seed must contain an appointment that already has a visit');
    await expectMySqlError(
      c.execute(
        `INSERT INTO visits (visit_code, patient_id, appointment_id, visit_date, status, created_by)
         VALUES (?, ?, ?, CURDATE(), 'OPEN', ?)`,
        [`VIS-T${rid()}`, appt.patient_id, appt.id, adminUserId]
      ),
      'ER_DUP_ENTRY',
      'second visit for the same appointment'
    );
  });
});

// ---------------------------------------------------------------------------
// 6. FIFO arrival sequence and transaction-safe allocation (committed + cleaned)
// ---------------------------------------------------------------------------
test('FIFO: arrival_sequence keeps increasing across a database reconnect and survives restarts', async () => {
  const tag = rid();
  const tokenA = `TKT-${tag}-A`;
  const tokenB = `TKT-${tag}-B`;
  const originalCounter = Number((await q("SELECT current_value FROM sequence_counters WHERE name = 'ARRIVAL_SEQUENCE'"))[0].current_value);
  const dateStr = await today(conn);
  let identity = null;
  try {
    // Session 1: allocate and commit the first entry.
    const c1 = await createAppConnection();
    let first;
    try {
      await c1.beginTransaction();
      identity = await makeTestIdentity(c1, tag);
      const arrival = await nextArrival(c1);
      const tokenNo = await nextTokenNo(c1, deptId.CARD, dateStr);
      await insertQueueRow(c1, { tokenId: tokenA, visitId: identity.visitId, departmentId: deptId.CARD, dateStr, tokenNo, arrival });
      await c1.commit();
      first = { arrival, tokenNo };
    } finally {
      await c1.end();
    }

    // Session 2 (a brand new connection = simulated restart): allocate the next entry.
    const c2 = await createAppConnection();
    let second;
    try {
      await c2.beginTransaction();
      const arrival = await nextArrival(c2);
      const tokenNo = await nextTokenNo(c2, deptId.CARD, dateStr);
      await insertQueueRow(c2, { tokenId: tokenB, visitId: identity.visitId, departmentId: deptId.ORTH, dateStr, tokenNo: await nextTokenNo(c2, deptId.ORTH, dateStr), arrival });
      await c2.commit();
      second = { arrival, tokenNo };
    } finally {
      await c2.end();
    }

    assert.equal(second.arrival, first.arrival + 1, 'arrival sequence must continue from the persisted counter');
    assert.equal(second.tokenNo, first.tokenNo + 1, 'token number must continue per department and day');

    const [[counter]] = await conn.execute("SELECT current_value FROM sequence_counters WHERE name = 'ARRIVAL_SEQUENCE'");
    assert.equal(Number(counter.current_value), second.arrival, 'persistent counter must equal the last allocated value');
  } finally {
    await cleanupRows({
      tokenIds: [tokenA, tokenB],
      visitCodes: identity ? [identity.visitCode] : [],
      patientCodes: identity ? [identity.patientCode] : [],
      arrivalCounter: originalCounter,
    });
  }
});

test('concurrency: a department row lock serialises token and arrival allocation across sessions', async () => {
  const tag = rid();
  const dateStr = await today(conn);
  const originalCounter = Number((await q("SELECT current_value FROM sequence_counters WHERE name = 'ARRIVAL_SEQUENCE'"))[0].current_value);
  const token1 = `TKT-${tag}-1`;
  const token2 = `TKT-${tag}-2`;
  const c1 = await createAppConnection();
  const c2 = await createAppConnection();
  const identities = [];
  let committed = false;
  try {
    await c1.beginTransaction();
    identities.push(await makeTestIdentity(c1, rid()));
    identities.push(await makeTestIdentity(c2, rid()));

    // Session 1 holds the department row lock and allocates the first token.
    await c1.execute('SELECT id FROM departments WHERE id = ? FOR UPDATE', [deptId.CARD]);
    const arrival1 = await nextArrival(c1);
    const tokenNo1 = await nextTokenNo(c1, deptId.CARD, dateStr);
    await insertQueueRow(c1, { tokenId: token1, visitId: identities[0].visitId, departmentId: deptId.CARD, dateStr, tokenNo: tokenNo1, arrival: arrival1 });

    // Session 2 starts while session 1 is uncommitted. It must wait on the same lock.
    let resolved = false;
    const p2 = (async () => {
      await c2.beginTransaction();
      await c2.execute('SELECT id FROM departments WHERE id = ? FOR UPDATE', [deptId.CARD]);
      const arrival = await nextArrival(c2);
      const tokenNo = await nextTokenNo(c2, deptId.CARD, dateStr);
      await insertQueueRow(c2, { tokenId: token2, visitId: identities[1].visitId, departmentId: deptId.CARD, dateStr, tokenNo, arrival });
      await c2.commit();
      resolved = true;
      return { arrival, tokenNo };
    })();
    p2.catch(() => {}); // handled below

    await new Promise((resolve) => setTimeout(resolve, 250));
    assert.equal(resolved, false, 'second session must wait for the department row lock');

    await c1.commit();
    committed = true;
    const second = await p2;
    assert.equal(second.tokenNo, tokenNo1 + 1, 'tokens must be allocated sequentially');
    assert.equal(second.arrival, arrival1 + 1, 'arrival sequences must be sequential');
  } finally {
    try { await c1.rollback(); } catch { /* ignore */ }
    try { await c2.rollback(); } catch { /* ignore */ }
    await c1.end();
    await c2.end();
    if (committed) {
      await cleanupRows({
        tokenIds: [token1, token2],
        visitCodes: identities.map((i) => i.visitCode),
        patientCodes: identities.map((i) => i.patientCode),
        arrivalCounter: originalCounter,
      });
    }
  }
});
