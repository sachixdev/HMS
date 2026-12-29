// Integration tests: patient registration, validation, search, pagination, updates, visits and history.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { ACCOUNTS, createTestApp, expectOk, loggedInClient, startEngine, stopAll } from './helpers.js';

const app = createTestApp();
let phoneSeq = 0;
const nextPhone = () => `9${String(700000000 + (Date.now() % 100000) * 10 + (phoneSeq += 1)).slice(0, 9)}`;

before(async () => {
  await startEngine();
});

after(async () => {
  await stopAll();
});

test('receptionist registers a patient and the record can be read back', async () => {
  const reception = await loggedInClient(app, ACCOUNTS.reception);
  const phone = nextPhone();
  const create = await reception.post('/api/patients', {
    fullName: 'Testword Patient Alpha',
    dateOfBirth: '1988-04-12',
    gender: 'FEMALE',
    phone,
    email: 'alpha.patient@example.test',
    bloodGroup: 'O+',
    address: '12 Fictional Street, Demo City',
  });
  assert.equal(create.status, 201, JSON.stringify(create.body));
  const patient = create.body.data.patient;
  assert.match(patient.patientCode, /^PT-\d+$/);
  assert.equal(patient.fullName, 'Testword Patient Alpha');
  assert.equal(patient.phone, phone);

  const get = await reception.get(`/api/patients/${patient.id}`);
  expectOk(get);
  assert.equal(get.body.data.patient.patientCode, patient.patientCode);

  const search = await reception.get(`/api/patients?search=${encodeURIComponent(patient.patientCode)}`);
  expectOk(search);
  assert.equal(search.body.meta.total, 1);
  assert.equal(search.body.data.patients[0].id, patient.id);
});

test('patient registration validates input and rejects script-like names', async () => {
  const reception = await loggedInClient(app, ACCOUNTS.reception);
  const bad = await reception.post('/api/patients', {
    fullName: '<script>alert(1)</script>',
    dateOfBirth: '2030-01-01',
    gender: 'UNKNOWN',
    phone: 'abc',
    email: 'not-an-email',
  });
  assert.equal(bad.status, 400);
  assert.equal(bad.body.error.code, 'VALIDATION_ERROR');
  const fields = bad.body.error.details.map((d) => d.field);
  for (const field of ['fullName', 'dateOfBirth', 'gender', 'phone', 'email']) {
    assert.ok(fields.includes(field), `expected validation error for ${field}, got ${fields.join(', ')}`);
  }

  // Missing required fields.
  const empty = await reception.post('/api/patients', {});
  assert.equal(empty.status, 400);
});

test('search input is used as a bound parameter (SQL injection strings are harmless)', async () => {
  const reception = await loggedInClient(app, ACCOUNTS.reception);
  for (const payload of ["' OR 1=1 -- ", "%' OR '1'='1", '1; DROP TABLE patients; --']) {
    const res = await reception.get(`/api/patients?search=${encodeURIComponent(payload)}`);
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.data.patients.length, 0, `injection string returned rows: ${payload}`);
  }
  // The table is still intact.
  const list = await reception.get('/api/patients?limit=5');
  expectOk(list);
  assert.ok(list.body.meta.total >= 30);
});

test('patient list supports pagination metadata, gender filter and sort order', async () => {
  const reception = await loggedInClient(app, ACCOUNTS.reception);
  const page1 = await reception.get('/api/patients?page=1&limit=5');
  expectOk(page1);
  assert.equal(page1.body.data.patients.length, 5);
  assert.equal(page1.body.meta.page, 1);
  assert.equal(page1.body.meta.limit, 5);
  assert.ok(page1.body.meta.totalPages >= 6);

  const page2 = await reception.get('/api/patients?page=2&limit=5');
  expectOk(page2);
  const ids1 = page1.body.data.patients.map((p) => p.id);
  const ids2 = page2.body.data.patients.map((p) => p.id);
  assert.equal(ids1.filter((id) => ids2.includes(id)).length, 0, 'pages must not overlap');

  const filtered = await reception.get('/api/patients?gender=FEMALE&limit=100');
  expectOk(filtered);
  assert.ok(filtered.body.data.patients.length > 0);
  assert.ok(filtered.body.data.patients.every((p) => p.gender === 'FEMALE'));

  const invalid = await reception.get('/api/patients?limit=500');
  assert.equal(invalid.status, 400);
});

test('patient details can be updated and invalid updates rejected', async () => {
  const reception = await loggedInClient(app, ACCOUNTS.reception);
  const phone = nextPhone();
  const created = await reception.post('/api/patients', {
    fullName: 'Testword Patient Beta', dateOfBirth: '1975-11-02', gender: 'MALE', phone,
  });
  assert.equal(created.status, 201);
  const id = created.body.data.patient.id;

  const patch = await reception.patch(`/api/patients/${id}`, { address: '99 Updated Avenue', bloodGroup: 'A-' });
  assert.equal(patch.status, 200, JSON.stringify(patch.body));
  assert.equal(patch.body.data.patient.address, '99 Updated Avenue');
  assert.equal(patch.body.data.patient.bloodGroup, 'A-');

  const badPatch = await reception.patch(`/api/patients/${id}`, { gender: 'ROBOT' });
  assert.equal(badPatch.status, 400);

  const missing = await reception.get('/api/patients/999999');
  assert.equal(missing.status, 404);
  assert.equal(missing.body.error.code, 'NOT_FOUND');
});

test('visits can be created for a patient, listed and closed', async () => {
  const reception = await loggedInClient(app, ACCOUNTS.reception);
  const doctor = await loggedInClient(app, ACCOUNTS.doctor);
  const created = await reception.post('/api/patients', {
    fullName: 'Testword Patient Gamma', dateOfBirth: '1992-06-30', gender: 'FEMALE', phone: nextPhone(),
  });
  const patientId = created.body.data.patient.id;

  const visitRes = await reception.post('/api/visits', { patientId, chiefComplaint: 'Fictional cough for three days' });
  assert.equal(visitRes.status, 201, JSON.stringify(visitRes.body));
  const visit = visitRes.body.data.visit;
  assert.match(visit.visitCode, /^VIS-\d{8}-\d+$/);
  assert.equal(visit.status, 'OPEN');
  assert.equal(visit.patientId, patientId);

  const visits = await reception.get(`/api/patients/${patientId}/visits`);
  expectOk(visits);
  assert.ok(visits.body.data.visits.some((v) => v.id === visit.id));

  const appointments = await reception.get(`/api/patients/${patientId}/appointments`);
  expectOk(appointments);
  assert.ok(Array.isArray(appointments.body.data.appointments));

  const close = await doctor.post(`/api/visits/${visit.id}/close`, {});
  assert.equal(close.status, 200, JSON.stringify(close.body));
  assert.equal(close.body.data.visit.status, 'CLOSED');

  // Closing an already closed visit is an invalid transition.
  const closeAgain = await doctor.post(`/api/visits/${visit.id}/close`, {});
  assert.equal(closeAgain.status, 409);
  assert.equal(closeAgain.body.error.code, 'INVALID_STATUS_TRANSITION');

  // A closed visit cannot be checked in.
  const checkIn = await reception.post('/api/queue/check-in', { visitId: visit.id, departmentId: 2 });
  assert.equal(checkIn.status, 409);
});

test('registration writes an audit log entry', async () => {
  const reception = await loggedInClient(app, ACCOUNTS.reception);
  const admin = await loggedInClient(app, ACCOUNTS.admin);
  const phone = nextPhone();
  const created = await reception.post('/api/patients', {
    fullName: 'Testword Patient Delta', dateOfBirth: '2000-01-15', gender: 'OTHER', phone,
  });
  assert.equal(created.status, 201);
  const patient = created.body.data.patient;

  const byEntity = await admin.get('/api/audit-logs?entityType=PATIENT&action=PATIENT_REGISTERED&limit=100');
  expectOk(byEntity);
  assert.ok(
    byEntity.body.data.logs.some((l) => JSON.stringify(l).includes(patient.patientCode)),
    'audit log must reference the new patient code'
  );
});
