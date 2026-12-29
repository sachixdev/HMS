// Repository: persistent sequence counters (arrival order, patient/appointment/visit codes).
// All functions take an open transaction connection because callers hold row locks.
/** Current database date ('YYYY-MM-DD') and time ('YYYY-MM-DD HH:MM:SS'). */
export async function currentDate(conn) {
  const [rows] = await conn.execute("SELECT DATE_FORMAT(CURDATE(), '%Y-%m-%d') AS date, NOW() AS now");
  return rows[0];
}

/** Atomically increment and return a named counter (row locked FOR UPDATE). */
export async function next(conn, name) {
  const [rows] = await conn.execute('SELECT current_value FROM sequence_counters WHERE name = ? FOR UPDATE', [name]);
  if (rows.length === 0) throw new Error(`Sequence counter "${name}" is not initialised.`);
  const nextValue = Number(rows[0].current_value) + 1;
  await conn.execute('UPDATE sequence_counters SET current_value = ? WHERE name = ?', [nextValue, name]);
  return nextValue;
}

/** Global persistent arrival sequence (FIFO tie-breaker). Seeded by the demo seed. */
export async function nextArrival(conn) {
  const [rows] = await conn.execute('SELECT current_value FROM sequence_counters WHERE name = ? FOR UPDATE', ['ARRIVAL_SEQUENCE']);
  if (rows.length === 0) {
    await conn.execute("INSERT INTO sequence_counters (name, current_value) VALUES ('ARRIVAL_SEQUENCE', 1)");
    return 1;
  }
  const nextValue = Number(rows[0].current_value) + 1;
  await conn.execute('UPDATE sequence_counters SET current_value = ? WHERE name = ?', [nextValue, 'ARRIVAL_SEQUENCE']);
  return nextValue;
}

export async function nextPatientCode(conn) {
  await conn.execute(
    `INSERT IGNORE INTO sequence_counters (name, current_value)
     SELECT 'PATIENT_SEQ', COALESCE(MAX(CAST(SUBSTRING(patient_code, 4) AS UNSIGNED)), 0) FROM patients`
  );
  return next(conn, 'PATIENT_SEQ');
}

export async function nextAppointmentCode(conn) {
  await conn.execute(
    `INSERT IGNORE INTO sequence_counters (name, current_value)
     SELECT 'APPOINTMENT_SEQ', COALESCE(MAX(CAST(SUBSTRING(appointment_code, 5) AS UNSIGNED)), 0) FROM appointments`
  );
  return next(conn, 'APPOINTMENT_SEQ');
}

export async function nextVisitCode(conn, dateStr) {
  const compact = dateStr.replaceAll('-', '');
  const name = `VISIT_${compact}`;
  await conn.execute(
    `INSERT IGNORE INTO sequence_counters (name, current_value)
     SELECT ?, COALESCE(MAX(CAST(SUBSTRING(visit_code, 14) AS UNSIGNED)), 0)
       FROM visits WHERE visit_code LIKE ?`,
    [name, `VIS-${compact}-%`]
  );
  return next(conn, name);
}
