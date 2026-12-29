#!/usr/bin/env node
// ----------------------------------------------------------------------------
// MediQueue - demonstration seed script
// ----------------------------------------------------------------------------
// ACADEMIC PROTOTYPE: every person, phone number, email, diagnosis and event
// below is FICTIONAL and generated for classroom demonstration only.
//
// - Passwords are hashed with bcrypt before they reach the database. No
//   plaintext password is stored anywhere.
// - The script is re-runnable: it clears the demo tables, then re-inserts a
//   consistent data set inside one transaction.
// - Dates are relative to the day the script runs, so the live queue always
//   looks "current".
//
// Usage: npm run db:seed          (optional: SEED_DEMO_PASSWORD=... in .env)
// ----------------------------------------------------------------------------
import bcrypt from 'bcryptjs';
import { dbConfig, createAppConnection, describeTarget, explainError } from './lib.js';

if (process.env.NODE_ENV === 'production') {
  console.error('[db:seed] Refusing to seed demo data when NODE_ENV=production.');
  process.exit(1);
}

const DEMO_PASSWORD = process.env.SEED_DEMO_PASSWORD || 'MediQueue@123';

// Use a strong, unique password for the first production-style run that creates
// its own staff. The default literal here is only for the academic seed.
const DEMO_PASSWORD_IS_DEFAULT = DEMO_PASSWORD === 'MediQueue@123';
if (process.env.NODE_ENV !== 'development' && DEMO_PASSWORD_IS_DEFAULT) {
  console.error(
    '[db:seed] SEED_DEMO_PASSWORD still uses the academic default. Set it to a unique',
    'value before you treat this database as anything other than a demo instance.'
  );
}

// ---------------------------------------------------------------------------
// Small deterministic helpers
// ---------------------------------------------------------------------------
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
const hhmm = (d) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;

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
// Fictional master data definitions
// ---------------------------------------------------------------------------
const ROLES = [
  ['ADMIN', 'System administration, staff accounts, settings and audit review'],
  ['RECEPTIONIST', 'Patient registration, appointments, check-in and token generation'],
  ['DOCTOR', 'Consultations, clinical notes and clinician-assigned priorities'],
  ['NURSE', 'Clinical staff: priority assessment and queue support under supervision'],
];

const PRIORITY_LEVELS = [
  [1, 'Routine', '#6c757d', 'Routine visit. No stated urgency. Academic demo level.', 120],
  [2, 'Low', '#0d6efd', 'Mild concern. Can safely wait longer. Academic demo level.', 60],
  [3, 'Moderate', '#ffc107', 'Needs attention within the current session. Academic demo level.', 30],
  [4, 'High', '#fd7e14', 'Should be seen soon. Academic demo level.', 15],
  [5, 'Critical', '#dc3545', 'Immediate attention. Academic demo level (NOT a triage protocol).', 0],
];

const DEPARTMENTS = [
  { code: 'CARD', name: 'Cardiology', description: 'Heart and vascular care', location: 'Block A, Floor 2' },
  { code: 'GENM', name: 'General Medicine', description: 'General consultation and internal medicine', location: 'Block A, Floor 1' },
  { code: 'ORTH', name: 'Orthopedics', description: 'Bone, joint and sports injury care', location: 'Block B, Floor 2' },
  { code: 'PEDS', name: 'Pediatrics', description: 'Child and newborn health', location: 'Block C, Floor 1' },
  { code: 'NEUR', name: 'Neurology', description: 'Brain, spine and nervous system care', location: 'Block B, Floor 3' },
  { code: 'EMER', name: 'Emergency', description: 'Emergency and trauma care (24x7)', location: 'Ground Floor, Emergency Wing' },
];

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

const STAFF = {
  admin: { name: 'Meera Krishnan', email: 'admin@mediqueue.test', phone: '+91-90000-10001' },
  receptionists: [
    { name: 'Anita Sharma', email: 'reception1@mediqueue.test', phone: '+91-90000-10002' },
    { name: 'Rahul Verma', email: 'reception2@mediqueue.test', phone: '+91-90000-10003' },
  ],
  nurses: [
    { name: 'Kavya Nair', email: 'nurse1@mediqueue.test', phone: '+91-90000-10004' },
    { name: 'Fatima Sheikh', email: 'nurse2@mediqueue.test', phone: '+91-90000-10005' },
  ],
};

// 30 fictional patients. [fullName, gender, dob, bloodGroup]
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
  0: { diagnosis: 'Stable angina (fictional demo diagnosis)', note: 'ECG shows no acute changes. Advised cardiac diet, daily walking and review in two weeks (fictional demo note).', rx: 'Tablet Demo-Aspirin 75 mg once daily after food; Tablet Demo-Statin 10 mg at night (fictional)' },
  1: { diagnosis: 'Acute viral fever (fictional demo diagnosis)', note: 'Vitals stable. Advised hydration, rest and paracetamol for fever (fictional demo note).', rx: 'Tablet Demo-Paracetamol 650 mg every 6 hours as needed; ORS sachets (fictional)' },
  2: { diagnosis: 'Soft tissue strain of the knee (fictional demo diagnosis)', note: 'No fracture on X-ray. Advised ice packs, rest and physiotherapy (fictional demo note).', rx: 'Tablet Demo-Ibuprofen 400 mg twice daily after food for 5 days (fictional)' },
  3: { diagnosis: 'Upper respiratory tract infection (fictional demo diagnosis)', note: 'Child is playful and hydrated. Parents advised on warning signs and follow-up (fictional demo note).', rx: 'Syrup Demo-Cetirizine 5 ml at night for 5 days (fictional)' },
  4: { diagnosis: 'Tension-type headache (fictional demo diagnosis)', note: 'Neurological examination normal. Advised sleep hygiene and stress reduction (fictional demo note).', rx: 'Tablet Demo-Paracetamol 500 mg as needed, maximum 3 per day (fictional)' },
  5: { diagnosis: 'Minor soft tissue injury (fictional demo diagnosis)', note: 'Wound cleaned and dressed. Tetanus prophylaxis reviewed. Advised dressing review in 3 days (fictional demo note).', rx: 'Tablet Demo-Paracetamol 500 mg as needed; topical antiseptic (fictional)' },
};

// ---------------------------------------------------------------------------
// Seed
// ---------------------------------------------------------------------------
async function seed() {
  console.log(`[db:seed] Target: ${describeTarget()}`);
  console.log('[db:seed] Seeding FICTIONAL demonstration data (academic prototype).');
  const conn = await createAppConnection();

  const q = async (sql, params = []) => {
    const [result] = await conn.execute(sql, params);
    return result;
  };
  const insert = async (sql, params = []) => (await q(sql, params)).insertId;

  try {
    // ---- 1. Clear demo tables (keep schema_migrations) ----
    await conn.query('SET FOREIGN_KEY_CHECKS = 0');
    for (const table of [
      'audit_logs', 'notifications', 'medical_records', 'priority_change_history',
      'queue_entries', 'visits', 'appointments', 'doctor_schedules', 'doctors',
      'patients', 'users', 'app_settings', 'sequence_counters', 'departments',
      'priority_levels', 'roles',
    ]) {
      await conn.query(`TRUNCATE TABLE \`${table}\``);
    }
    await conn.query('SET FOREIGN_KEY_CHECKS = 1');

    await conn.beginTransaction();

    // ---- 2. Reference data ----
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
      deptIds.push(
        await insert(
          'INSERT INTO departments (code, name, description, location, is_active) VALUES (?, ?, ?, ?, 1)',
          [d.code, d.name, d.description, d.location]
        )
      );
    }

    // ---- 3. Staff users (bcrypt hashes only) ----
    const passwordHash = bcrypt.hashSync(DEMO_PASSWORD, 10);
    const createdBase = dt(addDays(NOW, -30));

    const addUser = async (role, fullName, email, phone = null) =>
      insert(
        `INSERT INTO users (role_id, full_name, email, password_hash, phone, is_active, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, 1, ?, ?)`,
        [roleIds[role], fullName, email, passwordHash, phone, createdBase, createdBase]
      );

    const adminId = await addUser('ADMIN', STAFF.admin.name, STAFF.admin.email, STAFF.admin.phone);
    const receptionIds = [];
    for (const r of STAFF.receptionists) receptionIds.push(await addUser('RECEPTIONIST', r.name, r.email, r.phone));
    const nurseIds = [];
    for (const n of STAFF.nurses) nurseIds.push(await addUser('NURSE', n.name, n.email, n.phone));

    const doctorUserIds = [];
    const doctorIds = [];
    for (let i = 0; i < DOCTORS.length; i++) {
      const d = DOCTORS[i];
      const email = d.name.replace(/^Dr\.\s*/, '').toLowerCase().replace(/\s+/g, '.') + '@mediqueue.test';
      const userId = await addUser('DOCTOR', d.name, email, `+91-90000-${20001 + i}`);
      doctorUserIds.push(userId);
      doctorIds.push(
        await insert(
          `INSERT INTO doctors (user_id, department_id, specialization, license_number, room_number, is_available, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, 1, ?, ?)`,
          [userId, deptIds[d.dept], d.specialization, `MQ-LIC-${pad(1001 + i, 4)}`, d.room, createdBase, createdBase]
        )
      );
    }

    // Weekly schedules: Mon-Fri 09:00-13:00 for all doctors; Emergency 08:00-20:00 every day.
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

    // ---- 4. Patients ----
    const patientIds = [];
    for (let i = 0; i < PATIENTS.length; i++) {
      const [fullName, gender, dob, bloodGroup] = PATIENTS[i];
      const contact = PATIENTS[(i + 7) % PATIENTS.length][0]; // fictional emergency contact (another demo patient)
      patientIds.push(
        await insert(
          `INSERT INTO patients
             (patient_code, full_name, date_of_birth, gender, phone, email, address, blood_group,
              emergency_contact_name, emergency_contact_phone, created_by, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            `PT-${pad(i + 1, 6)}`, fullName, dob, gender,
            `+91-90000-${10001 + i}`, `patient${pad(i + 1)}@example.test`,
            `House ${10 + i}, Rose Garden Layout, Bengaluru 5600${pad(10 + i)} (fictional address)`,
            bloodGroup, contact, `+91-90000-${10001 + ((i + 7) % PATIENTS.length)}`,
            receptionIds[0], createdBase, createdBase,
          ]
        )
      );
    }

    // ---- 5. Workflow state shared by appointments / visits / queue ----
    let appointmentSeq = 0;
    const visitDayCounter = new Map();
    const tokenSeq = new Map(); // `${deptIdx}|${dateStr}` -> last token number
    const slotCursor = new Map(); // `${doctorIdx}|${dateStr}` -> next slot offset
    let arrivalSeq = 0;
    let recordSeq = 0;

    const nextSlot = (doctorIdx, dateStr, stepMin = 15) => {
      const key = `${doctorIdx}|${dateStr}`;
      const offset = slotCursor.get(key) ?? 0;
      const minutes = 9 * 60 + offset;
      if (minutes > 12 * 60 + 45) throw new Error(`Slot overflow for doctor ${doctorIdx} on ${dateStr}`);
      slotCursor.set(key, offset + stepMin);
      return `${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}:00`;
    };

    const addAppointment = async (o) => {
      appointmentSeq += 1;
      const code = `APT-${pad(appointmentSeq, 6)}`;
      return insert(
        `INSERT INTO appointments
           (appointment_code, patient_id, doctor_id, appointment_date, appointment_time, duration_minutes, reason,
            status, booked_by, checked_in_at, cancelled_by, cancelled_at, cancellation_reason, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          code, patientIds[o.patientIdx], doctorIds[o.doctorIdx], o.dateStr, o.time, o.duration ?? 15, o.reason,
          o.status, o.bookedBy, o.checkedInAt ? dt(o.checkedInAt) : null,
          o.cancelledBy ?? null, o.cancelledAt ? dt(o.cancelledAt) : null, o.cancelReason ?? null,
          dt(o.createdAt), dt(o.updatedAt ?? o.createdAt),
        ]
      );
    };

    const addVisit = async (o) => {
      const n = (visitDayCounter.get(o.dateStr) ?? 0) + 1;
      visitDayCounter.set(o.dateStr, n);
      const code = `VIS-${compactDate(o.dateStr)}-${pad(n, 3)}`;
      return insert(
        `INSERT INTO visits (visit_code, patient_id, appointment_id, visit_date, chief_complaint, status, created_by, created_at, updated_at, closed_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          code, patientIds[o.patientIdx], o.appointmentId ?? null, o.dateStr, o.chiefComplaint, o.status,
          o.createdBy, dt(o.createdAt), dt(o.closedAt ?? o.createdAt), o.closedAt ? dt(o.closedAt) : null,
        ]
      );
    };

    const addQueueEntry = async (o) => {
      const key = `${o.deptIdx}|${o.dateStr}`;
      const tokenNo = (tokenSeq.get(key) ?? 0) + 1;
      tokenSeq.set(key, tokenNo);
      arrivalSeq += 1;
      const deptCode = DEPARTMENTS[o.deptIdx].code;
      const tokenId = `${deptCode}-${compactDate(o.dateStr)}-${pad(tokenNo, 3)}`;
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
          o.priorityReason, o.prioritySetBy, o.createdBy, dt(o.completion ?? o.called ?? o.checkIn),
        ]
      );
      // Priority audit trail: initial assignment, then optional escalation / de-escalation.
      const initialPriority = o.initialPriority ?? 1;
      await insertHistory(entryId, null, initialPriority, 'INITIAL_ASSIGNMENT', o.initialReason, o.initialBy, addMinutes(o.checkIn, 2));
      if (o.priority !== initialPriority) {
        await insertHistory(
          entryId, initialPriority, o.priority,
          o.priority > initialPriority ? 'ESCALATION' : 'DE-ESCALATION',
          o.priorityReason, o.prioritySetBy, o.escalatedAt ?? addMinutes(o.checkIn, 6)
        );
      }
      return { entryId, tokenId, tokenNo };
    };

    const insertHistory = (entryId, prev, next, type, reason, by, when) =>
      insert(
        `INSERT INTO priority_change_history (queue_entry_id, previous_priority, new_priority, change_type, reason, changed_by, changed_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [entryId, prev, next, type, reason, by, dt(when)]
      );

    const addRecordsForVisit = async (visitId, deptIdx, patientIdx, doctorIdx, when) => {
      recordSeq += 1;
      const t = RECORD_TEMPLATES[deptIdx];
      const doctorUserId = doctorUserIds[doctorIdx];
      const base = { systolic: 108 + (recordSeq % 6) * 4, diastolic: 68 + (recordSeq % 5) * 3, temp: 36.4 + (recordSeq % 5) * 0.2, pulse: 68 + (recordSeq % 7) * 4 };
      await q(
        `INSERT INTO medical_records (visit_id, doctor_id, record_type, title, content, blood_pressure, temperature_c, pulse_bpm, weight_kg, height_cm, created_by, created_at, updated_at)
         VALUES (?, ?, 'VITALS', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          visitId, doctorIds[doctorIdx], 'Vitals at consultation (fictional demo)',
          'Vitals recorded by the attending clinician. All values are fictional demonstration data.',
          `${base.systolic}/${base.diastolic} mmHg`, base.temp.toFixed(1), base.pulse,
          (52 + (recordSeq % 8) * 5.5).toFixed(2), (150 + (recordSeq % 7) * 4.5).toFixed(2),
          doctorUserId, dt(when), dt(when),
        ]
      );
      await q(
        `INSERT INTO medical_records (visit_id, doctor_id, record_type, title, content, created_by, created_at, updated_at)
         VALUES (?, ?, 'CONSULTATION_NOTE', ?, ?, ?, ?, ?)`,
        [
          visitId, doctorIds[doctorIdx], 'Consultation note (fictional demo)',
          `Diagnosis: ${t.diagnosis}. ${t.note}`,
          doctorUserId, dt(addMinutes(when, 4)), dt(addMinutes(when, 4)),
        ]
      );
      await q(
        `INSERT INTO medical_records (visit_id, doctor_id, record_type, title, content, created_by, created_at, updated_at)
         VALUES (?, ?, 'PRESCRIPTION', ?, ?, ?, ?, ?)`,
        [
          visitId, doctorIds[doctorIdx], 'Prescription (fictional demo)',
          `${t.rx}. Fictional demonstration prescription - not medical advice.`,
          doctorUserId, dt(addMinutes(when, 6)), dt(addMinutes(when, 6)),
        ]
      );
    };

    const COMPLETED_REASON = 'Routine visit at check-in (fictional demo)';

    // ---- 6. Historical consultations (last 7 weekdays) ----
    const pastDays = lastWeekdays(7, TODAY);
    let histDoctorCursor = 0;
    for (let d = 0; d < pastDays.length; d++) {
      const dateStr = ymd(pastDays[d]);
      for (let k = 0; k < 3; k++) {
        const doctorIdx = (histDoctorCursor + k * 2) % DOCTORS.length;
        histDoctorCursor += 1;
        const deptIdx = DOCTORS[doctorIdx].dept;
        const patientIdx = (d * 3 + k) % PATIENTS.length;
        const time = nextSlot(doctorIdx, dateStr);
        const apptStart = at(dateStr, time.slice(0, 5));
        const reason = COMPLAINTS[deptIdx][(d + k) % COMPLAINTS[deptIdx].length];
        const apptId = await addAppointment({
          patientIdx, doctorIdx, dateStr, time, status: 'COMPLETED', reason,
          bookedBy: receptionIds[(d + k) % receptionIds.length],
          checkedInAt: addMinutes(apptStart, -18),
          createdAt: addMinutes(apptStart, -60 * 24 * 2),
          updatedAt: addMinutes(apptStart, 25),
        });
        const visitId = await addVisit({
          patientIdx, appointmentId: apptId, dateStr, chiefComplaint: reason, status: 'CLOSED',
          createdBy: receptionIds[0], createdAt: addMinutes(apptStart, -18), closedAt: addMinutes(apptStart, 25),
        });
        const priority = 1 + ((d + k) % 3); // Routine, Low, Moderate
        await addQueueEntry({
          visitId, deptIdx, dateStr, priority,
          status: 'COMPLETED',
          checkIn: addMinutes(apptStart, -18),
          called: addMinutes(apptStart, -4),
          consultStart: addMinutes(apptStart, 0),
          completion: addMinutes(apptStart, 12 + (k % 3) * 3),
          doctorIdx,
          initialPriority: priority,
          initialReason: COMPLETED_REASON, initialBy: receptionIds[0],
          priorityReason: COMPLETED_REASON, prioritySetBy: receptionIds[0],
          createdBy: receptionIds[0],
        });
        await addRecordsForVisit(visitId, deptIdx, patientIdx, doctorIdx, addMinutes(apptStart, 2));
      }

      // Two historical walk-in consultations per day
      for (let w = 0; w < 2; w++) {
        const deptIdx = (d + w * 2) % DEPARTMENTS.length;
        const doctorIdx = DOCTORS.findIndex((doc) => doc.dept === deptIdx);
        const patientIdx = (10 + d * 2 + w) % PATIENTS.length;
        const checkIn = at(dateStr, '10:30', w * 35);
        const reason = COMPLAINTS[deptIdx][(d + w + 1) % COMPLAINTS[deptIdx].length];
        const visitId = await addVisit({
          patientIdx, dateStr, chiefComplaint: reason, status: 'CLOSED',
          createdBy: receptionIds[1], createdAt: checkIn, closedAt: addMinutes(checkIn, 55),
        });
        const initial = w === 0 ? 2 : 1;
        const escalated = w === 0 && d % 2 === 0;
        const finalPriority = escalated ? 4 : initial;
        const escReason = `${COMPLAINTS[deptIdx][0].replace(' (fictional)', '')} - reviewed by clinical staff (fictional demo)`;
        await addQueueEntry({
          visitId, deptIdx, dateStr, priority: finalPriority,
          status: 'COMPLETED',
          checkIn, called: addMinutes(checkIn, 14), consultStart: addMinutes(checkIn, 17),
          completion: addMinutes(checkIn, 40), doctorIdx,
          initialPriority: initial, initialReason: 'Walk-in check-in (fictional demo)', initialBy: receptionIds[1],
          priorityReason: escalated ? escReason : 'Walk-in check-in (fictional demo)',
          prioritySetBy: escalated ? nurseIds[d % nurseIds.length] : receptionIds[1],
          escalatedAt: addMinutes(checkIn, 6), createdBy: receptionIds[1],
        });
        await addRecordsForVisit(visitId, deptIdx, patientIdx, doctorIdx, addMinutes(checkIn, 20));
      }
    }

    // ---- 7. Cancelled and no-show historical appointments ----
    for (let c = 0; c < 4; c++) {
      const dateStr = ymd(pastDays[1 + c]);
      const doctorIdx = c % DOCTORS.length;
      const time = nextSlot(doctorIdx, dateStr);
      const created = at(dateStr, '09:00', -60 * 24);
      await addAppointment({
        patientIdx: 20 + c, doctorIdx, dateStr, time, status: 'CANCELLED',
        reason: 'Follow-up consultation (fictional)', bookedBy: receptionIds[0],
        cancelledBy: receptionIds[c % 2], cancelledAt: addMinutes(created, 300),
        cancelReason: c % 2 === 0 ? 'Patient requested reschedule (fictional)' : 'Doctor on leave (fictional)',
        createdAt: created, updatedAt: addMinutes(created, 300),
      });
    }
    for (let n = 0; n < 2; n++) {
      const dateStr = ymd(pastDays[3 + n]);
      const doctorIdx = (5 + n * 2) % DOCTORS.length;
      const time = nextSlot(doctorIdx, dateStr);
      const created = at(dateStr, '09:00', -60 * 24);
      await addAppointment({
        patientIdx: 24 + n, doctorIdx, dateStr, time, status: 'NO_SHOW',
        reason: 'Review consultation (fictional)', bookedBy: receptionIds[1],
        createdAt: created, updatedAt: addMinutes(at(dateStr, time.slice(0, 5)), 30),
      });
    }

    // ---- 8. Today's appointments ----
    // 8a. Four CHECKED_IN appointments linked to today's active visits (see section 9).
    const checkedInAppointments = [
      { patientIdx: 0, doctorIdx: 0, checkIn: at(TODAY_STR, '08:40'), reason: 'Chest discomfort (fictional)' },
      { patientIdx: 6, doctorIdx: 2, checkIn: at(TODAY_STR, '08:30'), reason: 'Fever and weakness (fictional)' },
      { patientIdx: 10, doctorIdx: 6, checkIn: at(TODAY_STR, '08:35'), reason: 'Cough and poor feeding (fictional)' },
      { patientIdx: 19, doctorIdx: 10, checkIn: at(TODAY_STR, '08:45'), reason: 'Minor injury after fall (fictional)' },
    ];
    const checkedInAppointmentIds = [];
    for (const a of checkedInAppointments) {
      const dateStr = TODAY_STR;
      const time = nextSlot(a.doctorIdx, dateStr);
      checkedInAppointmentIds.push(
        await addAppointment({
          patientIdx: a.patientIdx, doctorIdx: a.doctorIdx, dateStr, time, status: 'CHECKED_IN',
          reason: a.reason, bookedBy: receptionIds[0], checkedInAt: a.checkIn,
          createdAt: addDays(a.checkIn, -1), updatedAt: a.checkIn,
        })
      );
    }

    // 8b. Six BOOKED appointments later today.
    for (let b = 0; b < 6; b++) {
      const doctorIdx = [1, 3, 4, 5, 7, 8][b];
      const dateStr = TODAY_STR;
      const time = nextSlot(doctorIdx, dateStr);
      await addAppointment({
        patientIdx: 22 + (b % 8), doctorIdx, dateStr, time, status: 'BOOKED',
        reason: COMPLAINTS[DOCTORS[doctorIdx].dept][b % 4], bookedBy: receptionIds[b % 2],
        createdAt: addDays(NOW, -1), updatedAt: addDays(NOW, -1),
      });
    }

    // 8c. Two CANCELLED appointments today.
    for (let c = 0; c < 2; c++) {
      const doctorIdx = [9, 11][c];
      const time = nextSlot(doctorIdx, TODAY_STR);
      const created = addDays(NOW, -2);
      await addAppointment({
        patientIdx: 26 + c, doctorIdx, dateStr: TODAY_STR, time, status: 'CANCELLED',
        reason: 'Consultation (fictional)', bookedBy: receptionIds[0],
        cancelledBy: receptionIds[1], cancelledAt: addMinutes(created, 90),
        cancelReason: 'Patient not available (fictional)', createdAt: created, updatedAt: addMinutes(created, 90),
      });
    }

    // 8d. Upcoming booked appointments on the next three weekdays.
    const futureDays = nextWeekdays(3, TODAY);
    let futureCount = 0;
    for (let f = 0; f < futureDays.length; f++) {
      const dateStr = ymd(futureDays[f]);
      for (let k = 0; k < 3; k++) {
        const doctorIdx = (f * 3 + k * 4 + 1) % DOCTORS.length;
        const time = nextSlot(doctorIdx, dateStr);
        await addAppointment({
          patientIdx: (f * 3 + k * 5) % PATIENTS.length, doctorIdx, dateStr, time, status: 'BOOKED',
          reason: COMPLAINTS[DOCTORS[doctorIdx].dept][(f + k) % 4], bookedBy: receptionIds[k % 2],
          createdAt: addMinutes(NOW, -120), updatedAt: addMinutes(NOW, -120),
        });
        futureCount += 1;
      }
    }

    // ---- 9. Today's active queues (the data the C++ Max Heap will schedule) ----
    // Each entry: patient, doctor, priority (clinician-assigned final level), optional escalation, one of the
    // active statuses WAITING / CALLED / IN_CONSULTATION. Times are relative to today's demo morning.
    const activePlan = {
      0: [ // Cardiology
        { p: 0, doc: 0, status: 'IN_CONSULTATION', final: 5, initial: 3, checkIn: '08:40', called: '09:02', consult: '09:05', appt: 0,
          reason: 'ECG ordered for severe chest pain with sweating (fictional demo escalation)' },
        { p: 1, doc: null, status: 'WAITING', final: 4, initial: 1, checkIn: '08:55',
          reason: 'Crushing chest discomfort and known angina history (fictional demo escalation)' },
        { p: 2, doc: null, status: 'WAITING', final: 3, initial: 3, checkIn: '09:00',
          reason: 'Moderate chest tightness noted at clinical assessment (fictional demo)' },
        { p: 3, doc: null, status: 'WAITING', final: 1, initial: 1, checkIn: '09:05', reason: 'Default routine priority at reception (fictional demo)' },
        { p: 4, doc: null, status: 'WAITING', final: 2, initial: 2, checkIn: '09:10', reason: 'Mild breathlessness on exertion (fictional demo)' },
        { p: 5, doc: null, status: 'WAITING', final: 5, initial: 1, checkIn: '09:20', escalateAt: '09:24',
          reason: 'Emergency escalation demonstration: suspected acute coronary syndrome (fictional demo)' },
      ],
      1: [ // General Medicine
        { p: 6, doc: 2, status: 'CALLED', final: 2, initial: 2, checkIn: '08:30', called: '09:15', appt: 1,
          reason: 'High fever with weakness (fictional demo)' },
        { p: 7, doc: null, status: 'WAITING', final: 1, initial: 1, checkIn: '08:50', reason: 'Default routine priority at reception (fictional demo)' },
        { p: 8, doc: null, status: 'WAITING', final: 3, initial: 3, checkIn: '09:00', reason: 'Persistent vomiting with dehydration (fictional demo)' },
        { p: 9, doc: null, status: 'WAITING', final: 1, initial: 1, checkIn: '09:12', reason: 'Default routine priority at reception (fictional demo)' },
      ],
      2: [ // Orthopedics
        { p: 10, doc: null, status: 'WAITING', final: 4, initial: 1, checkIn: '09:02',
          reason: 'Open fracture of right forearm after a fall (fictional demo escalation)' },
        { p: 11, doc: null, status: 'WAITING', final: 2, initial: 2, checkIn: '09:04', reason: 'Ankle sprain, able to walk (fictional demo)' },
        { p: 12, doc: null, status: 'WAITING', final: 1, initial: 1, checkIn: '09:08', reason: 'Default routine priority at reception (fictional demo)' },
      ],
      3: [ // Pediatrics
        { p: 10, doc: 6, status: 'IN_CONSULTATION', final: 3, initial: 3, checkIn: '08:35', called: '09:00', consult: '09:03', appt: 2,
          reason: 'Cough and poor feeding assessed by pediatric nurse (fictional demo)' },
        { p: 19, doc: null, status: 'WAITING', final: 4, initial: 1, checkIn: '08:58',
          reason: 'Child with breathing difficulty (fictional demo escalation)' },
        { p: 26, doc: null, status: 'WAITING', final: 1, initial: 1, checkIn: '09:06', reason: 'Default routine priority at reception (fictional demo)' },
        { p: 21, doc: null, status: 'WAITING', final: 2, initial: 2, checkIn: '09:14', reason: 'Mild rash and itching (fictional demo)' },
      ],
      4: [ // Neurology
        { p: 17, doc: null, status: 'WAITING', final: 4, initial: 4, checkIn: '09:01',
          reason: 'Sudden weakness on one side - stroke alert pathway (fictional demo)' },
        { p: 18, doc: null, status: 'WAITING', final: 1, initial: 1, checkIn: '09:07', reason: 'Default routine priority at reception (fictional demo)' },
      ],
      5: [ // Emergency
        { p: 19, doc: 10, status: 'CALLED', final: 5, initial: 1, checkIn: '08:45', called: '09:10', appt: 3,
          reason: 'Emergency escalation demonstration: trauma after fall, clinician review (fictional demo)' },
        { p: 20, doc: null, status: 'WAITING', final: 3, initial: 3, checkIn: '08:56', reason: 'Acute abdominal pain (fictional demo)' },
        { p: 21, doc: null, status: 'WAITING', final: 2, initial: 2, checkIn: '09:03', reason: 'Deep cut on left hand, bleeding controlled (fictional demo)' },
      ],
    };

    const todayEntryTimes = new Map(); // tokenNo label -> entry for notifications
    for (let deptIdx = 0; deptIdx < DEPARTMENTS.length; deptIdx++) {
      const list = activePlan[deptIdx];
      for (const item of list) {
        const checkIn = at(TODAY_STR, item.checkIn);
        const called = item.called ? at(TODAY_STR, item.called) : null;
        const consultStart = item.consult ? at(TODAY_STR, item.consult) : null;
        const isAppointment = item.appt !== undefined;
        const apptId = isAppointment ? checkedInAppointmentIds[item.appt] : null;
        const complaint = COMPLAINTS[deptIdx][(deptIdx + (item.p % 4)) % 4];
        const visitId = await addVisit({
          patientIdx: item.p, appointmentId: apptId, dateStr: TODAY_STR, chiefComplaint: complaint,
          status: 'OPEN', createdBy: receptionIds[0], createdAt: checkIn,
        });
        if (isAppointment) {
          // keep appointment and visit timestamps aligned with the queue check-in
          await q('UPDATE appointments SET checked_in_at = ? WHERE id = ?', [dt(checkIn), apptId]);
        }
        const clinicianSetter = item.final === item.initial ? nurseIds[item.p % nurseIds.length] : nurseIds[(item.p + 1) % nurseIds.length];
        const entry = await addQueueEntry({
          visitId, deptIdx, dateStr: TODAY_STR, priority: item.final,
          status: item.status, checkIn, called, consultStart, completion: null,
          doctorIdx: item.doc,
          initialPriority: item.initial, initialReason: 'Default routine priority at reception (fictional demo)',
          initialBy: (item.final === item.initial && item.initial === 1) ? receptionIds[0] : nurseIds[item.p % nurseIds.length],
          priorityReason: item.reason, prioritySetBy: item.initial === 1 && item.final === 1 ? receptionIds[0] : clinicianSetter,
          escalatedAt: item.escalateAt ? at(TODAY_STR, item.escalateAt) : addMinutes(checkIn, 5),
          createdBy: receptionIds[0],
        });
        todayEntryTimes.set(`${deptIdx}:${item.p}`, { ...entry, checkIn, priority: item.final });
      }
    }

    // ---- 10. Notifications (fictional) ----
    const notifBase = addMinutes(NOW, -25);
    const criticalCard = todayEntryTimes.get('0:5');
    await q(
      `INSERT INTO notifications (user_id, role_id, title, message, type, link, is_read, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [null, roleIds.DOCTOR, 'Critical patient waiting in Cardiology',
        `Token ${criticalCard?.tokenId ?? 'CARD'} was escalated to Critical (level 5, fictional demo). Please review the queue.`,
        'CRITICAL', '/queue.html?dept=1', 0, dt(addMinutes(notifBase, 2))]
    );
    await q(
      `INSERT INTO notifications (user_id, role_id, title, message, type, link, is_read, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [null, roleIds.RECEPTIONIST, 'Queue update',
        'New tokens are waiting across 6 departments. Use the live queue board to monitor the display.', 'INFO',
        '/queue.html', 0, dt(notifBase)]
    );
    await q(
      `INSERT INTO notifications (user_id, role_id, title, message, type, link, is_read, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [doctorUserIds[0], null, 'Priority assessment needed',
        'A Routine patient in Cardiology reported worsening chest discomfort (fictional demo).', 'WARNING',
        '/queue.html?dept=1', 0, dt(addMinutes(notifBase, 1))]
    );
    await q(
      `INSERT INTO notifications (user_id, role_id, title, message, type, link, is_read, read_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [adminId, null, 'Demonstration database ready',
        'MediQueue seeded fictional demonstration data: 6 departments, 12 doctors and 30 patients.', 'SUCCESS',
        '/analytics.html', 0, null, dt(addMinutes(notifBase, -10))]
    );
    await q(
      `INSERT INTO notifications (user_id, role_id, title, message, type, link, is_read, read_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [receptionIds[0], null, 'Appointments for today',
        'Today has booked appointments in the morning and evening sessions (fictional demo).', 'INFO',
        '/appointments.html', 1, dt(addMinutes(notifBase, 5)), dt(addMinutes(notifBase, -5))]
    );
    await q(
      `INSERT INTO notifications (user_id, role_id, title, message, type, link, is_read, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [nurseIds[0], null, 'Triage desk reminder',
        'Priority levels are an academic demonstration. Record a reason for every escalation (fictional demo).', 'INFO',
        '/queue.html', 0, dt(addMinutes(notifBase, 3))]
    );

    // ---- 11. Audit log examples (fictional) ----
    const auditRows = [
      [null, 'SEED_DATABASE', 'SYSTEM', null, 'Seeded fictional demonstration data', { seed: true }, '127.0.0.1', addMinutes(NOW, -20)],
      [receptionIds[0], 'PATIENT_REGISTERED', 'PATIENT', 'PT-000001', 'Registered demo patient Aarav Sharma (fictional)', null, '127.0.0.1', addMinutes(checkInOf(todayEntryTimes, '0:0'), -15)],
      [receptionIds[0], 'APPOINTMENT_BOOKED', 'APPOINTMENT', 'APT-000001', 'Booked a demo appointment (fictional)', null, '127.0.0.1', addDays(NOW, -2)],
      [receptionIds[0], 'QUEUE_CHECKED_IN', 'QUEUE_ENTRY', criticalCard?.tokenId ?? null, 'Checked in patient and generated token (fictional demo)', null, '127.0.0.1', addMinutes(todayEntryTimes.get('0:5').checkIn, 1)],
      [nurseIds[1], 'PRIORITY_ESCALATED', 'QUEUE_ENTRY', criticalCard?.tokenId ?? null, 'Routine -> Critical: suspected acute coronary syndrome (fictional demo)', { from: 1, to: 5 }, '127.0.0.1', addMinutes(todayEntryTimes.get('0:5').checkIn, 4)],
      [nurseIds[0], 'PRIORITY_ESCALATED', 'QUEUE_ENTRY', todayEntryTimes.get('0:1').tokenId, 'Routine -> High: crushing chest discomfort (fictional demo)', { from: 1, to: 4 }, '127.0.0.1', addMinutes(todayEntryTimes.get('0:1').checkIn, 5)],
      [doctorUserIds[0], 'PATIENT_CALLED', 'QUEUE_ENTRY', todayEntryTimes.get('0:0').tokenId, 'Called next patient to consultation room A-201 (fictional demo)', null, '127.0.0.1', at(TODAY_STR, '09:02')],
      [doctorUserIds[0], 'CONSULTATION_STARTED', 'QUEUE_ENTRY', todayEntryTimes.get('0:0').tokenId, 'Consultation started (fictional demo)', null, '127.0.0.1', at(TODAY_STR, '09:05')],
      [adminId, 'SETTINGS_UPDATED', 'APP_SETTING', 'hospital_name', 'Updated hospital display name (fictional demo)', { old: 'MediQueue', new: 'MediQueue Demo Hospital' }, '127.0.0.1', addDays(NOW, -3)],
    ];
    for (const [userId, action, entityType, entityId, description, meta, ip, when] of auditRows) {
      await q(
        `INSERT INTO audit_logs (user_id, action, entity_type, entity_id, description, metadata, ip_address, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [userId, action, entityType, entityId, description, meta ? JSON.stringify(meta) : null, ip, dt(when)]
      );
    }

    function checkInOf(map, key) {
      return map.get(key)?.checkIn ?? NOW;
    }

    // ---- 12. Settings and persistent sequence counters ----
    const settings = [
      ['hospital_name', 'MediQueue Demo Hospital', 'Display name shown on the dashboard and public token display'],
      ['hospital_tagline', 'Priority-based outpatient queueing (academic prototype)', 'Short descriptive line'],
      ['prototype_notice', 'Academic prototype with fictional data. Not for clinical use.', 'Disclaimer shown across the application'],
      ['token_display_refresh_seconds', '10', 'Polling interval for public displays when sockets are unavailable'],
      ['default_slot_minutes', '15', 'Default appointment slot length'],
      ['demo_mode', 'true', 'Marks the instance as an academic demonstration'],
    ];
    for (const [key, value, description] of settings) {
      await q(
        'INSERT INTO app_settings (setting_key, setting_value, description, updated_by) VALUES (?, ?, ?, ?)',
        [key, value, description, adminId]
      );
    }
    await q('INSERT INTO sequence_counters (name, current_value) VALUES (?, ?)', ['ARRIVAL_SEQUENCE', arrivalSeq]);

    await conn.commit();

    // ---- 13. Summary ----
    const [counts] = await conn.query(`
      SELECT
        (SELECT COUNT(*) FROM roles) AS roles,
        (SELECT COUNT(*) FROM users) AS users,
        (SELECT COUNT(*) FROM doctors) AS doctors,
        (SELECT COUNT(*) FROM departments) AS departments,
        (SELECT COUNT(*) FROM patients) AS patients,
        (SELECT COUNT(*) FROM doctor_schedules) AS doctor_schedules,
        (SELECT COUNT(*) FROM appointments) AS appointments,
        (SELECT COUNT(*) FROM visits) AS visits,
        (SELECT COUNT(*) FROM queue_entries) AS queue_entries,
        (SELECT COUNT(*) FROM queue_entries WHERE status = 'WAITING') AS waiting_now,
        (SELECT COUNT(*) FROM priority_change_history) AS priority_changes,
        (SELECT COUNT(*) FROM medical_records) AS medical_records,
        (SELECT COUNT(*) FROM notifications) AS notifications,
        (SELECT COUNT(*) FROM audit_logs) AS audit_logs
    `);
    console.log('[db:seed] Done. Row counts:');
    console.table(counts[0]);
    if (process.env.SHOW_SEED_DEMO_ACCOUNTS === '1') {
      console.log(`[db:seed] Demo login (fictional accounts): admin@mediqueue.test / reception1@mediqueue.test / arjun.mehta@mediqueue.test`);
      console.log(`[db:seed] Demo password source: SEED_DEMO_PASSWORD in .env (default "${DEMO_PASSWORD}"). Stored only as bcrypt hashes.`);
    } else {
      console.log(`[db:seed] Seeded ${counts[0].users} staff accounts and ${counts[0].patients} fictional patients.`);
      console.log(`[db:seed] Demo account e-mail addresses are in the users table. Set SHOW_SEED_DEMO_ACCOUNTS=1 to reprint them.`);
    }
  } catch (err) {
    try { await conn.rollback(); } catch { /* ignore */ }
    console.error(`[db:seed] FAILED: ${explainError(err)}`);
    if (err && err.sql) console.error(`[db:seed] SQL: ${err.sql}`);
    process.exitCode = 1;
  } finally {
    await conn.end().catch(() => {});
  }
}

seed();
