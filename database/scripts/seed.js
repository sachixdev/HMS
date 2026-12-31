#!/usr/bin/env node
// ----------------------------------------------------------------------------
// MediQueue - two-role demonstration seed script (ADMIN & PATIENT only)
// ----------------------------------------------------------------------------
// ACADEMIC PROTOTYPE: every person, phone number, email, diagnosis and event
// below is FICTIONAL and generated for classroom demonstration only.
//
// - Exactly two authentication roles: ADMIN and PATIENT.
// - Doctors are independent database entities (no login accounts; user_id = NULL).
// - Passwords are hashed with bcrypt before they reach the database.
// - Re-runnable: clears demo tables, then re-inserts a consistent data set
//   inside one transaction.
//
// Usage: npm run db:seed          (optional: SEED_DEMO_PASSWORD=... in .env)
// ----------------------------------------------------------------------------
import bcrypt from 'bcryptjs';
import { createAppConnection, describeTarget, explainError } from './lib.js';

if (process.env.NODE_ENV === 'production') {
  console.error('[db:seed] Refusing to seed demo data when NODE_ENV=production.');
  process.exit(1);
}

const DEMO_PASSWORD = process.env.SEED_DEMO_PASSWORD || 'MediQueue@123';

const pad = (n, w = 2) => String(n).padStart(w, '0');
const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const compactDate = (dateStr) => dateStr.replaceAll('-', '');
const dt = (d) =>
  `${ymd(d)} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
const at = (dateStr, hhmm, addMinutes = 0) => {
  const [y, m, d] = dateStr.split('-').map(Number);
  const [h, mi] = hhmm.split(':').map(Number);
  const result = new Date(y, m - 1, d, h, mi, 0, 0);
  result.setMinutes(result.getMinutes() + addMinutes);
  return result;
};
const addDays = (d, n) => {
  const c = new Date(d);
  c.setDate(c.getDate() + n);
  return c;
};
const addMinutes = (d, n) => new Date(d.getTime() + n * 60000);
const isoDow = (d) => (d.getDay() === 0 ? 7 : d.getDay());

const NOW = new Date();
const TODAY = new Date(NOW.getFullYear(), NOW.getMonth(), NOW.getDate());
const TODAY_STR = ymd(TODAY);

function lastWeekdays(count, fromDate) {
  const days = [];
  let cursor = addDays(fromDate, -1);
  while (days.length < count) {
    if (isoDow(cursor) <= 5) days.push(new Date(cursor));
    cursor = addDays(cursor, -1);
  }
  return days.reverse();
}
function nextWeekdays(count, fromDate) {
  const days = [];
  let cursor = addDays(fromDate, 1);
  while (days.length < count) {
    if (isoDow(cursor) <= 5) days.push(new Date(cursor));
    cursor = addDays(cursor, 1);
  }
  return days;
}

// ---------------------------------------------------------------------------
// Master data (EXACTLY 2 ROLES: ADMIN & PATIENT)
// ---------------------------------------------------------------------------
const ROLES = [
  ['ADMIN', 'Hospital administrator with full operational management access'],
  ['PATIENT', 'Patient self-service portal (own appointments, tokens, queue tracking and released records)'],
];

const PRIORITY_LEVELS = [
  [1, 'Routine', '#64748b', 'Routine visit. No stated urgency. Academic demo level.', 120],
  [2, 'Low', '#0d7a71', 'Mild concern. Can safely wait longer. Academic demo level.', 60],
  [3, 'Moderate', '#d97706', 'Needs attention within the current session. Academic demo level.', 30],
  [4, 'High', '#ea580c', 'Should be seen soon. Academic demo level.', 15],
  [5, 'Critical', '#dc2626', 'Immediate attention. Academic demo level (NOT a triage protocol).', 0],
];

const DEPARTMENTS = [
  { code: 'CARD', name: 'Cardiology', description: 'Heart and vascular care', location: 'Block A, Floor 2' },
  { code: 'GENM', name: 'General Medicine', description: 'General consultation and internal medicine', location: 'Block A, Floor 1' },
  { code: 'ORTH', name: 'Orthopedics', description: 'Bone, joint and sports injury care', location: 'Block B, Floor 2' },
  { code: 'PEDS', name: 'Pediatrics', description: 'Child and newborn health', location: 'Block C, Floor 1' },
  { code: 'NEUR', name: 'Neurology', description: 'Brain, spine and nervous system care', location: 'Block B, Floor 3' },
  { code: 'EMER', name: 'Emergency', description: 'Emergency and trauma care (24x7)', location: 'Ground Floor, Emergency Wing' },
];

// Independent doctor entities (no user accounts / logins).
const DOCTORS = [
  { name: 'Dr. Arjun Mehta', dept: 0, specialization: 'Interventional Cardiology', room: 'A-201' },
  { name: 'Dr. Divya Raghavan', dept: 0, specialization: 'Cardiac Electrophysiology', room: 'A-203' },
  { name: 'Dr. Rohan Iyer', dept: 1, specialization: 'Internal Medicine', room: 'A-105' },
  { name: 'Dr. Sneha Kulkarni', dept: 1, specialization: 'Family Medicine', room: 'A-107' },
  { name: 'Dr. Vikram Singh', dept: 2, specialization: 'Joint Replacement Surgery', room: 'B-205' },
  { name: 'Dr. Priya Deshmukh', dept: 2, specialization: 'Sports Medicine', room: 'B-207' },
  { name: 'Dr. Ananya Bose', dept: 3, specialization: 'Pediatric Medicine', room: 'C-102' },
  { name: 'Dr. Karthik Reddy', dept: 3, specialization: 'Neonatology', room: 'C-104' },
  { name: 'Dr. Siddharth Rao', dept: 4, specialization: 'Stroke Neurology', room: 'B-301' },
  { name: 'Dr. Nandini Pillai', dept: 4, specialization: 'Epilepsy and Movement Disorders', room: 'B-303' },
  { name: 'Dr. Imran Khan', dept: 5, specialization: 'Emergency Medicine', room: 'ER-01' },
  { name: 'Dr. Lakshmi Menon', dept: 5, specialization: 'Trauma Care', room: 'ER-03' },
];

const ADMIN_ACCOUNT = {
  name: 'Meera Krishnan',
  email: 'admin@mediqueue.test',
  phone: '+91-90000-10001',
};

const PATIENTS = [
  ['Aarav Sharma', 'MALE', '1987-04-12', 'O+'],
  ['Diya Nair', 'FEMALE', '1992-09-25', 'A+'],
  ['Kabir Malhotra', 'MALE', '1975-01-30', 'B+'],
  ['Isha Reddy', 'FEMALE', '2001-06-18', 'AB+'],
  ['Vivaan Patel', 'MALE', '1968-11-05', 'O-'],
  ['Ananya Iyer', 'FEMALE', '1995-03-14', 'A-'],
  ['Advik Joshi', 'MALE', '2019-07-22', 'B+'],
  ['Myra Desai', 'FEMALE', '1990-12-02', 'O+'],
  ['Arnav Kulkarni', 'MALE', '1982-08-09', 'A+'],
  ['Ira Chatterjee', 'FEMALE', '1979-05-27', 'B-'],
  ['Reyansh Gupta', 'MALE', '2015-02-11', 'O+'],
  ['Sara Fernandes', 'FEMALE', '1999-10-30', 'AB+'],
  ['Dhruv Menon', 'MALE', '1971-03-17', 'A+'],
  ['Kiara Shetty', 'FEMALE', '1988-06-21', 'B+'],
  ['Aryan Kapoor', 'MALE', '1993-01-08', 'O+'],
  ['Navya Rao', 'FEMALE', '2004-04-02', 'A-'],
  ['Vihaan Bhat', 'MALE', '1963-09-12', 'B-'],
  ['Zoya Ahmed', 'FEMALE', '1985-07-19', 'O+'],
  ['Rishi Verma', 'MALE', '1977-12-24', 'A+'],
  ['Anika Pillai', 'FEMALE', '2017-08-15', 'B+'],
  ['Karan Chopra', 'MALE', '1990-02-28', 'AB-'],
  ['Meher Kaul', 'FEMALE', '2009-11-11', 'O+'],
  ['Yash Thakur', 'MALE', '1980-05-06', 'A+'],
  ['Riya Sen', 'FEMALE', '1996-09-09', 'B+'],
  ['Om Prakash', 'MALE', '1958-01-19', 'O-'],
  ['Tara Krishnan', 'FEMALE', '1973-10-03', 'A+'],
  ['Neel Joshi', 'MALE', '2012-06-30', 'AB+'],
  ['Pooja Hegde', 'FEMALE', '1984-03-23', 'A-'],
  ['Sameer Qureshi', 'MALE', '1966-08-17', 'B+'],
  ['Ira Saxena', 'FEMALE', '2000-12-07', 'O+'],
];

const COMPLAINTS = {
  0: ['Chest tightness on exertion (fictional)', 'Palpitations for two days (fictional)', 'Follow-up for blood pressure (fictional)', 'Breathlessness while climbing stairs (fictional)'],
  1: ['Fever and body ache for three days (fictional)', 'Persistent cough and cold (fictional)', 'Routine diabetes review (fictional)', 'Stomach pain and vomiting (fictional)'],
  2: ['Knee pain after a minor fall (fictional)', 'Lower back pain for one week (fictional)', 'Shoulder stiffness (fictional)', 'Follow-up after fracture cast removal (fictional)'],
  3: ['Fever and poor appetite (fictional)', 'Routine vaccination visit (fictional)', 'Cough with noisy breathing (fictional)', 'Growth and nutrition review (fictional)'],
  4: ['Recurring headache for two weeks (fictional)', 'Tingling in fingers (fictional)', 'Follow-up after seizure (fictional)', 'Dizziness while standing (fictional)'],
  5: ['Road traffic accident, minor injuries (fictional)', 'Acute abdominal pain (fictional)', 'Deep cut on left hand (fictional)', 'High fever with weakness (fictional)'],
};

const RECORD_TEMPLATES = {
  0: { diagnosis: 'Stable angina (fictional demo)', note: 'ECG shows no acute changes. Advised cardiac diet and review in two weeks (fictional).', rx: 'Tablet Demo-Aspirin 75 mg once daily; Tablet Demo-Statin 10 mg at night (fictional)' },
  1: { diagnosis: 'Acute viral fever (fictional demo)', note: 'Vitals stable. Advised hydration, rest and paracetamol (fictional).', rx: 'Tablet Demo-Paracetamol 650 mg every 6h as needed (fictional)' },
  2: { diagnosis: 'Soft tissue knee strain (fictional demo)', note: 'No fracture on X-ray. Advised ice packs and physiotherapy (fictional).', rx: 'Tablet Demo-Ibuprofen 400 mg twice daily for 5 days (fictional)' },
  3: { diagnosis: 'Upper respiratory tract infection (fictional demo)', note: 'Hydrated. Parents advised on follow-up signs (fictional).', rx: 'Syrup Demo-Cetirizine 5 ml at night for 5 days (fictional)' },
  4: { diagnosis: 'Tension-type headache (fictional demo)', note: 'Neurological exam normal. Advised sleep hygiene (fictional).', rx: 'Tablet Demo-Paracetamol 500 mg as needed (fictional)' },
  5: { diagnosis: 'Minor soft tissue injury (fictional demo)', note: 'Wound cleaned and dressed. Review in 3 days (fictional).', rx: 'Topical antiseptic; Demo-Paracetamol 500 mg as needed (fictional)' },
};

async function seed() {
  console.log(`[db:seed] Target: ${describeTarget()}`);
  console.log('[db:seed] Seeding two-role (ADMIN & PATIENT) FICTIONAL demonstration data.');
  const conn = await createAppConnection();

  const q = async (sql, params = []) => {
    const [result] = await conn.execute(sql, params);
    return result;
  };
  const insert = async (sql, params = []) => (await q(sql, params)).insertId;

  try {
    await conn.query('SET FOREIGN_KEY_CHECKS = 0');
    for (const table of [
      'sessions', 'audit_logs', 'notifications', 'medical_records', 'priority_change_history',
      'queue_entries', 'visits', 'appointments', 'doctor_schedules', 'doctors',
      'patients', 'users', 'app_settings', 'sequence_counters', 'departments',
      'priority_levels', 'roles',
    ]) {
      await conn.query(`TRUNCATE TABLE \`${table}\``);
    }
    await conn.query('SET FOREIGN_KEY_CHECKS = 1');

    await conn.beginTransaction();

    // 1. Reference data
    const roleIds = {};
    for (const [name, description] of ROLES) {
      roleIds[name] = await insert('INSERT INTO roles (name, description) VALUES (?, ?)', [name, description]);
    }
    for (const [level, name, color, description, target] of PRIORITY_LEVELS) {
      await q(
        'INSERT INTO priority_levels (level, name, color, description, target_wait_minutes) VALUES (?, ?, ?, ?, ?)',
        [level, name, color, description, target]
      );
    }
    const deptIds = [];
    for (const d of DEPARTMENTS) {
      deptIds.push(await insert(
        'INSERT INTO departments (code, name, description, location, is_active) VALUES (?, ?, ?, ?, 1)',
        [d.code, d.name, d.description, d.location]
      ));
    }

    // 2. Administrator user account (no doctor/receptionist/nurse logins)
    const passwordHash = bcrypt.hashSync(DEMO_PASSWORD, 10);
    const createdBase = dt(addDays(NOW, -30));
    const addUser = async (role, fullName, email, phone = null) =>
      insert(
        `INSERT INTO users (role_id, full_name, email, password_hash, phone, is_active, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, 1, ?, ?)`,
        [roleIds[role], fullName, email, passwordHash, phone, createdBase, createdBase]
      );

    const adminId = await addUser('ADMIN', ADMIN_ACCOUNT.name, ADMIN_ACCOUNT.email, ADMIN_ACCOUNT.phone);

    // 3. Independent doctor entities (user_id = NULL)
    const doctorIds = [];
    for (let i = 0; i < DOCTORS.length; i++) {
      const d = DOCTORS[i];
      const email = `${d.name.replace(/^Dr\.\s*/, '').toLowerCase().replace(/\s+/g, '.')}@mediqueue.example`;
      doctorIds.push(await insert(
        `INSERT INTO doctors (user_id, full_name, email, phone, department_id, specialization, license_number, room_number, is_available, is_active, created_at, updated_at)
         VALUES (NULL, ?, ?, ?, ?, ?, ?, ?, 1, 1, ?, ?)`,
        [d.name, email, `+91-90000-${20001 + i}`, deptIds[d.dept], d.specialization, `MQ-LIC-${pad(1001 + i, 4)}`, d.room, createdBase, createdBase]
      ));
    }

    for (let i = 0; i < DOCTORS.length; i++) {
      const isEmergency = DOCTORS[i].dept === 5;
      const days = isEmergency ? [1, 2, 3, 4, 5, 6, 7] : [1, 2, 3, 4, 5];
      for (const day of days) {
        await q(
          `INSERT INTO doctor_schedules (doctor_id, day_of_week, start_time, end_time, slot_minutes, is_active)
           VALUES (?, ?, ?, ?, ?, 1)`,
          [doctorIds[i], day, isEmergency ? '08:00:00' : '09:00:00', isEmergency ? '20:00:00' : '13:00:00', isEmergency ? 30 : 15]
        );
      }
    }

    // 4. Patients (first 5 patients also get PATIENT login accounts linked via user_id)
    const patientIds = [];
    const patientUserIds = [];
    for (let i = 0; i < PATIENTS.length; i++) {
      const [fullName, gender, dob, bloodGroup] = PATIENTS[i];
      const email = `patient${pad(i + 1)}@example.test`;
      const phone = `+91-90000-${10001 + i}`;
      let linkedUserId = null;
      if (i < 5) {
        linkedUserId = await addUser('PATIENT', fullName, email, phone);
      }
      patientUserIds.push(linkedUserId);
      const contact = PATIENTS[(i + 7) % PATIENTS.length][0];
      patientIds.push(await insert(
        `INSERT INTO patients
           (user_id, patient_code, full_name, date_of_birth, gender, phone, email, address, blood_group,
            emergency_contact_name, emergency_contact_phone, created_by, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          linkedUserId, `PT-${pad(i + 1, 6)}`, fullName, dob, gender, phone, email,
          `House ${10 + i}, Wellness Avenue, Demo City (fictional address)`,
          bloodGroup, contact, `+91-90000-${10001 + ((i + 7) % PATIENTS.length)}`,
          adminId, createdBase, createdBase,
        ]
      ));
    }

    // 5. Appointments, Visits, Queue Entries & Records
    let appointmentSeq = 0;
    const visitDayCounter = new Map();
    const tokenSeq = new Map();
    const slotCursor = new Map();
    let arrivalSeq = 0;
    let recordSeq = 0;

    const nextSlot = (doctorIdx, dateStr, stepMin = 15) => {
      const key = `${doctorIdx}|${dateStr}`;
      const offset = slotCursor.get(key) ?? 0;
      const minutes = 9 * 60 + offset;
      slotCursor.set(key, offset + stepMin);
      return `${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}:00`;
    };

    const addAppointment = async (o) => {
      appointmentSeq += 1;
      return insert(
        `INSERT INTO appointments
           (appointment_code, patient_id, doctor_id, appointment_date, appointment_time, duration_minutes, reason,
            status, booked_by, approved_by, approved_at, checked_in_at, cancelled_by, cancelled_at, cancellation_reason, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          `APT-${pad(appointmentSeq, 6)}`, patientIds[o.patientIdx], doctorIds[o.doctorIdx], o.dateStr, o.time,
          o.duration ?? 15, o.reason, o.status, o.bookedBy ?? adminId,
          o.status === 'BOOKED' || o.status === 'CHECKED_IN' || o.status === 'COMPLETED' ? adminId : null,
          o.status === 'BOOKED' || o.status === 'CHECKED_IN' || o.status === 'COMPLETED' ? dt(o.createdAt) : null,
          o.checkedInAt ? dt(o.checkedInAt) : null,
          o.cancelledBy ?? null, o.cancelledAt ? dt(o.cancelledAt) : null, o.cancelReason ?? null,
          dt(o.createdAt), dt(o.updatedAt ?? o.createdAt),
        ]
      );
    };

    const addVisit = async (o) => {
      const n = (visitDayCounter.get(o.dateStr) ?? 0) + 1;
      visitDayCounter.set(o.dateStr, n);
      return insert(
        `INSERT INTO visits (visit_code, patient_id, appointment_id, visit_date, chief_complaint, status, created_by, created_at, updated_at, closed_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          `VIS-${compactDate(o.dateStr)}-${pad(n, 3)}`, patientIds[o.patientIdx], o.appointmentId ?? null,
          o.dateStr, o.chiefComplaint, o.status, adminId, dt(o.createdAt), dt(o.closedAt ?? o.createdAt),
          o.closedAt ? dt(o.closedAt) : null,
        ]
      );
    };

    const insertHistory = (entryId, prev, next, type, reason, when, isDemo = 0, authorizer = null) =>
      insert(
        `INSERT INTO priority_change_history
           (queue_entry_id, previous_priority, new_priority, change_type, reason, clinical_authorizer, is_demo_scenario, changed_by, changed_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [entryId, prev, next, type, reason, authorizer, isDemo, adminId, dt(when)]
      );

    const addQueueEntry = async (o) => {
      const key = `${o.deptIdx}|${o.dateStr}`;
      const tokenNo = (tokenSeq.get(key) ?? 0) + 1;
      tokenSeq.set(key, tokenNo);
      arrivalSeq += 1;
      const tokenId = `${DEPARTMENTS[o.deptIdx].code}-${compactDate(o.dateStr)}-${pad(tokenNo, 3)}`;
      const entryId = await insert(
        `INSERT INTO queue_entries
           (token_id, token_number, token_date, visit_id, department_id, priority_level, arrival_sequence, status,
            check_in_time, called_time, consultation_start_time, completion_time, assigned_doctor_id,
            priority_reason, priority_set_by, created_by, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          tokenId, tokenNo, o.dateStr, o.visitId, deptIds[o.deptIdx], o.priority, arrivalSeq, o.status,
          dt(o.checkIn), o.called ? dt(o.called) : null, o.consultStart ? dt(o.consultStart) : null,
          o.completion ? dt(o.completion) : null, o.doctorIdx != null ? doctorIds[o.doctorIdx] : null,
          o.priorityReason, adminId, adminId, dt(o.completion ?? o.called ?? o.checkIn),
        ]
      );
      const initialPriority = o.initialPriority ?? 1;
      await insertHistory(entryId, null, initialPriority, 'INITIAL_ASSIGNMENT', 'Routine check-in (fictional demo)', addMinutes(o.checkIn, 1), 1, 'Demo Triage Desk');
      if (o.priority !== initialPriority) {
        await insertHistory(
          entryId, initialPriority, o.priority,
          o.priority > initialPriority ? 'ESCALATION' : 'DE-ESCALATION',
          o.priorityReason, addMinutes(o.checkIn, 5), 1, 'Demo Attending Clinician'
        );
      }
      return { entryId, tokenId, tokenNo };
    };

    const addRecordsForVisit = async (visitId, deptIdx, doctorIdx, when, release = true) => {
      recordSeq += 1;
      const t = RECORD_TEMPLATES[deptIdx];
      await q(
        `INSERT INTO medical_records
           (visit_id, doctor_id, record_type, title, content, blood_pressure, temperature_c, pulse_bpm, weight_kg, height_cm,
            is_released, released_at, released_by, clinical_authorizer, is_clinical_locked, created_by, created_at, updated_at)
         VALUES (?, ?, 'CONSULTATION_NOTE', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)`,
        [
          visitId, doctorIds[doctorIdx], 'Consultation summary (fictional demo)',
          `Diagnosis: ${t.diagnosis}. ${t.note} Rx: ${t.rx}`,
          `${112 + (recordSeq % 5) * 4}/${72 + (recordSeq % 4) * 3} mmHg`,
          (36.5 + (recordSeq % 4) * 0.2).toFixed(1), 70 + (recordSeq % 6) * 3,
          (58 + (recordSeq % 6) * 4.5).toFixed(2), (160 + (recordSeq % 5) * 3.5).toFixed(2),
          release ? 1 : 0, release ? dt(addMinutes(when, 10)) : null, release ? adminId : null,
          'Demo Attending Clinician', adminId, dt(when), dt(when),
        ]
      );
    };

    // 6. Historical consultations (last 7 weekdays)
    const pastDays = lastWeekdays(7, TODAY);
    let cursor = 0;
    for (let d = 0; d < pastDays.length; d++) {
      const dateStr = ymd(pastDays[d]);
      for (let k = 0; k < 3; k++) {
        const doctorIdx = (cursor + k * 2) % DOCTORS.length;
        cursor += 1;
        const deptIdx = DOCTORS[doctorIdx].dept;
        const patientIdx = (d * 3 + k) % PATIENTS.length;
        const time = nextSlot(doctorIdx, dateStr);
        const apptStart = at(dateStr, time.slice(0, 5));
        const reason = COMPLAINTS[deptIdx][(d + k) % COMPLAINTS[deptIdx].length];
        const apptId = await addAppointment({
          patientIdx, doctorIdx, dateStr, time, status: 'COMPLETED', reason,
          checkedInAt: addMinutes(apptStart, -15), createdAt: addDays(apptStart, -2), updatedAt: addMinutes(apptStart, 20),
        });
        const visitId = await addVisit({
          patientIdx, appointmentId: apptId, dateStr, chiefComplaint: reason, status: 'CLOSED',
          createdAt: addMinutes(apptStart, -15), closedAt: addMinutes(apptStart, 25),
        });
        const prio = 1 + ((d + k) % 3);
        await addQueueEntry({
          visitId, deptIdx, dateStr, priority: prio, status: 'COMPLETED',
          checkIn: addMinutes(apptStart, -15), called: addMinutes(apptStart, -3),
          consultStart: apptStart, completion: addMinutes(apptStart, 14),
          doctorIdx, initialPriority: prio, priorityReason: 'Routine demo consultation',
        });
        await addRecordsForVisit(visitId, deptIdx, doctorIdx, addMinutes(apptStart, 5), patientIdx < 5 || (d + k) % 2 === 0);
      }
    }

    // 7. Today's appointments (pending + booked + checked in)
    await addAppointment({
      patientIdx: 0, doctorIdx: 0, dateStr: TODAY_STR, time: nextSlot(0, TODAY_STR),
      status: 'CHECKED_IN', reason: 'Chest discomfort review (fictional)', checkedInAt: at(TODAY_STR, '08:40'), createdAt: addDays(NOW, -1),
    });
    await addAppointment({
      patientIdx: 1, doctorIdx: 2, dateStr: TODAY_STR, time: nextSlot(2, TODAY_STR),
      status: 'PENDING', reason: 'Routine follow-up request (fictional)', bookedBy: patientUserIds[1], createdAt: addMinutes(NOW, -30),
    });
    for (let b = 0; b < 4; b++) {
      const doctorIdx = [1, 3, 4, 6][b];
      await addAppointment({
        patientIdx: 5 + b, doctorIdx, dateStr: TODAY_STR, time: nextSlot(doctorIdx, TODAY_STR),
        status: 'BOOKED', reason: COMPLAINTS[DOCTORS[doctorIdx].dept][b % 4], createdAt: addDays(NOW, -1),
      });
    }
    const futureDays = nextWeekdays(2, TODAY);
    for (let f = 0; f < futureDays.length; f++) {
      const dateStr = ymd(futureDays[f]);
      for (let k = 0; k < 2; k++) {
        const doctorIdx = (f * 2 + k * 3 + 1) % DOCTORS.length;
        await addAppointment({
          patientIdx: (f * 2 + k) % 5, doctorIdx, dateStr, time: nextSlot(doctorIdx, dateStr),
          status: k === 0 ? 'PENDING' : 'BOOKED', reason: COMPLAINTS[DOCTORS[doctorIdx].dept][k],
          bookedBy: patientUserIds[(f * 2 + k) % 5], createdAt: addMinutes(NOW, -60),
        });
      }
    }

    // 8. Today's active queue entries (real C++ Max Heap input!)
    const activePlan = {
      0: [
        { p: 0, doc: 0, status: 'IN_CONSULTATION', final: 5, initial: 3, checkIn: '08:40', called: '09:00', consult: '09:03', reason: 'Severe chest pain demo escalation (fictional)' },
        { p: 1, doc: null, status: 'WAITING', final: 4, initial: 1, checkIn: '08:55', reason: 'High-priority cardiac demo scenario (fictional)' },
        { p: 2, doc: null, status: 'WAITING', final: 3, initial: 3, checkIn: '09:00', reason: 'Moderate tightness demo (fictional)' },
        { p: 3, doc: null, status: 'WAITING', final: 1, initial: 1, checkIn: '09:05', reason: 'Routine visit (fictional)' },
        { p: 4, doc: null, status: 'WAITING', final: 5, initial: 1, checkIn: '09:15', reason: 'Emergency demo escalation (fictional)' },
      ],
      1: [
        { p: 6, doc: 2, status: 'CALLED', final: 2, initial: 2, checkIn: '08:30', called: '09:10', reason: 'High fever demo (fictional)' },
        { p: 7, doc: null, status: 'WAITING', final: 1, initial: 1, checkIn: '08:50', reason: 'Routine visit (fictional)' },
        { p: 8, doc: null, status: 'WAITING', final: 3, initial: 3, checkIn: '09:00', reason: 'Dehydration review demo (fictional)' },
      ],
      2: [
        { p: 10, doc: null, status: 'WAITING', final: 4, initial: 1, checkIn: '09:02', reason: 'Forearm injury demo (fictional)' },
        { p: 11, doc: null, status: 'WAITING', final: 2, initial: 2, checkIn: '09:04', reason: 'Ankle sprain demo (fictional)' },
      ],
      3: [
        { p: 12, doc: null, status: 'WAITING', final: 3, initial: 3, checkIn: '09:01', reason: 'Pediatric fever demo (fictional)' },
        { p: 13, doc: null, status: 'WAITING', final: 1, initial: 1, checkIn: '09:08', reason: 'Routine growth check (fictional)' },
      ],
      4: [
        { p: 17, doc: null, status: 'WAITING', final: 4, initial: 4, checkIn: '09:01', reason: 'Neurological alert demo (fictional)' },
      ],
      5: [
        { p: 19, doc: 10, status: 'CALLED', final: 5, initial: 1, checkIn: '08:45', called: '09:08', reason: 'Emergency trauma demo (fictional)' },
        { p: 20, doc: null, status: 'WAITING', final: 3, initial: 3, checkIn: '08:56', reason: 'Acute abdominal pain demo (fictional)' },
      ],
    };

    for (let deptIdx = 0; deptIdx < DEPARTMENTS.length; deptIdx++) {
      for (const item of activePlan[deptIdx] || []) {
        const checkIn = at(TODAY_STR, item.checkIn);
        const visitId = await addVisit({
          patientIdx: item.p, dateStr: TODAY_STR, chiefComplaint: item.reason,
          status: 'OPEN', createdAt: checkIn,
        });
        await addQueueEntry({
          visitId, deptIdx, dateStr: TODAY_STR, priority: item.final,
          status: item.status, checkIn,
          called: item.called ? at(TODAY_STR, item.called) : null,
          consultStart: item.consult ? at(TODAY_STR, item.consult) : null,
          doctorIdx: item.doc, initialPriority: item.initial, priorityReason: item.reason,
        });
      }
    }

    // 9. Notifications & Audit logs
    await q(
      `INSERT INTO notifications (user_id, role_id, title, message, type, link, is_read) VALUES (?, NULL, ?, ?, 'INFO', '/patient/live-queue.html', 0)`,
      [patientUserIds[1], 'Queue token active', 'Your Cardiology token is waiting in the live C++ priority queue (fictional demo).']
    );
    await q(
      `INSERT INTO notifications (user_id, role_id, title, message, type, link, is_read) VALUES (NULL, ?, ?, ?, 'SUCCESS', '/admin/analytics.html', 0)`,
      [roleIds.ADMIN, 'Two-role demo database ready', 'Seeded ADMIN + 5 PATIENT logins, 12 detached doctors, 6 departments and 30 fictional patients.']
    );
    await q(
      `INSERT INTO audit_logs (user_id, action, entity_type, entity_id, description, ip_address)
       VALUES (?, 'SEED_DATABASE', 'SYSTEM', NULL, 'Seeded two-role ADMIN/PATIENT academic demo database', '127.0.0.1')`,
      [adminId]
    );

    // 10. Settings & Sequence Counter
    const settings = [
      ['hospital_name', 'MediQueue Demo Hospital', 'Display name shown across homepage and portals'],
      ['hospital_tagline', 'Priority-based outpatient queueing powered by C++17', 'Short tagline'],
      ['hospital_phone', '+1 (800) 555-0190', 'Main hospital reception contact number'],
      ['hospital_emergency_phone', '+1 (800) 555-0199', '24/7 emergency contact number'],
      ['hospital_email', 'contact@mediqueue.example', 'Support email address'],
      ['hospital_address', '42 Wellness Avenue, Medical District', 'Campus street address'],
      ['hospital_hours', 'Mon - Sat: 8:00 AM - 8:00 PM (Emergency 24/7)', 'Outpatient visiting hours'],
      ['prototype_notice', 'Academic prototype with fictional data only. Not for real clinical use.', 'Disclaimer shown across pages'],
      ['token_display_refresh_seconds', '10', 'Fallback polling interval for public display'],
      ['default_slot_minutes', '15', 'Default appointment slot length'],
      ['demo_mode', 'true', 'Academic demonstration marker'],
    ];
    for (const [k, v, desc] of settings) {
      await q(
        'INSERT INTO app_settings (setting_key, setting_value, description, updated_by) VALUES (?, ?, ?, ?)',
        [k, v, desc, adminId]
      );
    }
    await q('INSERT INTO sequence_counters (name, current_value) VALUES (?, ?)', ['ARRIVAL_SEQUENCE', arrivalSeq]);

    await conn.commit();
    console.log('[db:seed] Complete. Seeded 2 roles (ADMIN, PATIENT), 1 admin, 5 patient logins, 12 detached doctors, 6 departments, 30 patients.');
  } catch (err) {
    try { await conn.rollback(); } catch { /* ignore */ }
    console.error(`[db:seed] FAILED: ${explainError(err)}`);
    process.exitCode = 1;
  } finally {
    await conn.end().catch(() => {});
  }
}

seed();
