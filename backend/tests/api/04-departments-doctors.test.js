// Integration tests: department management, doctor management, schedules and slots.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { ACCOUNTS, createTestApp, expectOk, loggedInClient, nextWeekdayDate, startEngine, stopAll } from './helpers.js';

const app = createTestApp();
const state = {};

before(async () => {
  await startEngine();
});

after(async () => {
  await stopAll();
});

test('admin creates a department; duplicate code and invalid payloads are rejected', async () => {
  const admin = await loggedInClient(app, ACCOUNTS.admin);
  const create = await admin.post('/api/departments', {
    code: 'DERM',
    name: 'Dermatology',
    description: 'Fictional skin clinic for tests',
    location: 'Block D, Level 2',
  });
  assert.equal(create.status, 201, JSON.stringify(create.body));
  const dept = create.body.data.department;
  assert.equal(dept.code, 'DERM');
  assert.equal(dept.isActive, true);
  state.departmentId = dept.id;

  const duplicate = await admin.post('/api/departments', { code: 'DERM', name: 'Dermatology Two' });
  assert.equal(duplicate.status, 409);

  const invalid = await admin.post('/api/departments', { code: '1234', name: 'X' });
  assert.equal(invalid.status, 400);
  assert.equal(invalid.body.error.code, 'VALIDATION_ERROR');

  const list = await admin.get('/api/departments');
  expectOk(list);
  const found = list.body.data.departments.find((d) => d.id === dept.id);
  assert.ok(found, 'new department must appear in the list');
  assert.equal(found.waitingCount, 0);
  assert.equal(found.isIdle, true);
});

test('admin updates a department and can deactivate an idle department', async () => {
  const admin = await loggedInClient(app, ACCOUNTS.admin);
  const id = state.departmentId;

  const rename = await admin.patch(`/api/departments/${id}`, { location: 'Block D, Level 3', name: 'Dermatology Clinic' });
  assert.equal(rename.status, 200, JSON.stringify(rename.body));
  assert.equal(rename.body.data.department.location, 'Block D, Level 3');
  assert.equal(rename.body.data.department.name, 'Dermatology Clinic');

  const off = await admin.patch(`/api/departments/${id}`, { isActive: false });
  assert.equal(off.status, 200);
  assert.equal(off.body.data.department.isActive, false);

  // Inactive departments reject check-ins.
  const reception = await loggedInClient(app, ACCOUNTS.reception);
  const checkIn = await reception.post('/api/queue/check-in', { patientId: 1, departmentId: id });
  assert.equal(checkIn.status, 409);
  assert.equal(checkIn.body.error.code, 'DEPARTMENT_INACTIVE');

  const on = await admin.patch(`/api/departments/${id}`, { isActive: true });
  assert.equal(on.status, 200);
  assert.equal(on.body.data.department.isActive, true);
});

test('admin registers a doctor in the new department; duplicates and weak passwords are rejected', async () => {
  const admin = await loggedInClient(app, ACCOUNTS.admin);
  const payload = {
    fullName: 'Dr. Test Derm',
    email: 'derm.doctor@mediqueue.test',
    password: 'DermPass123',
    phone: '+91 90000 12345',
    departmentId: state.departmentId,
    specialization: 'Dermatology',
    licenseNumber: 'DEMO-DERM-001',
    roomNumber: 'D-301',
  };
  const create = await admin.post('/api/doctors', payload);
  assert.equal(create.status, 201, JSON.stringify(create.body));
  const doctor = create.body.data.doctor;
  assert.equal(doctor.fullName, 'Dr. Test Derm');
  assert.equal(doctor.departmentId, state.departmentId);
  assert.equal(doctor.isAvailable, true);
  assert.equal(doctor.password, undefined);
  assert.equal(doctor.passwordHash, undefined);
  state.doctorId = doctor.id;
  state.doctorEmail = payload.email;
  state.doctorPassword = payload.password;

  const duplicate = await admin.post('/api/doctors', { ...payload, licenseNumber: 'DEMO-DERM-002' });
  assert.equal(duplicate.status, 409);

  const weak = await admin.post('/api/doctors', { ...payload, email: 'weak.doctor@mediqueue.test', password: 'short', licenseNumber: 'DEMO-DERM-003' });
  assert.equal(weak.status, 400);

  const list = await admin.get(`/api/doctors?departmentId=${state.departmentId}`);
  expectOk(list);
  assert.equal(list.body.meta.total, 1);
  assert.equal(list.body.data.doctors[0].id, doctor.id);

  // New doctor can log in with the assigned password.
  const newDoctor = await loggedInClient(app, payload.email, payload.password);
  const me = await newDoctor.get('/api/auth/me');
  assert.equal(me.body.data.user.role, 'DOCTOR');
  assert.equal(me.body.data.user.doctorId, doctor.id);
});

test('doctor availability can be toggled by admin and schedules drive available slots', async () => {
  const admin = await loggedInClient(app, ACCOUNTS.admin);
  const id = state.doctorId;

  const unavailable = await admin.patch(`/api/doctors/${id}`, { isAvailable: false });
  assert.equal(unavailable.status, 200);
  assert.equal(unavailable.body.data.doctor.isAvailable, false);
  const available = await admin.patch(`/api/doctors/${id}`, { isAvailable: true });
  assert.equal(available.status, 200);
  assert.equal(available.body.data.doctor.isAvailable, true);

  const schedules = [1, 2, 3, 4, 5].map((dayOfWeek) => ({ dayOfWeek, startTime: '09:00', endTime: '11:00', slotMinutes: 30 }));
  const put = await admin.put(`/api/doctors/${id}/schedules`, { schedules });
  assert.equal(put.status, 200, JSON.stringify(put.body));

  const getSchedules = await admin.get(`/api/doctors/${id}/schedules`);
  expectOk(getSchedules);
  const saved = getSchedules.body.data.schedules ?? getSchedules.body.data.windows ?? [];
  assert.equal(saved.length, 5);

  // Invalid schedule window (end before start) is rejected or produces no slots.
  const badWindow = await admin.put(`/api/doctors/${id}/schedules`, {
    schedules: [{ dayOfWeek: 1, startTime: '12:00', endTime: '09:00', slotMinutes: 30 }],
  });
  assert.ok(badWindow.status >= 400 && badWindow.status < 500, `expected client error, got ${badWindow.status}`);

  // Restore the valid schedule for slot tests.
  const restore = await admin.put(`/api/doctors/${id}/schedules`, { schedules });
  assert.equal(restore.status, 200);

  const date = nextWeekdayDate();
  const slots = await admin.get(`/api/doctors/${id}/slots?date=${date}`);
  expectOk(slots);
  assert.equal(slots.body.data.doctorId, id);
  assert.equal(slots.body.data.slots.length, 4);
  assert.equal(slots.body.data.slots[0].time, '09:00');
  assert.equal(slots.body.data.slots[0].endTime, '09:30');

  const badDate = await admin.get(`/api/doctors/${id}/slots?date=2026-13-40`);
  assert.equal(badDate.status, 400);

  const missingDoctor = await admin.get(`/api/doctors/999999/slots?date=${date}`);
  assert.equal(missingDoctor.status, 404);
});

test('a department with active queue entries cannot be deactivated', async () => {
  const admin = await loggedInClient(app, ACCOUNTS.admin);
  const reception = await loggedInClient(app, ACCOUNTS.reception);
  const checkIn = await reception.post('/api/queue/check-in', {
    patientId: 2,
    departmentId: state.departmentId,
    chiefComplaint: 'Fictional rash review',
  });
  assert.equal(checkIn.status, 201, JSON.stringify(checkIn.body));
  state.activeEntryId = checkIn.body.data.entry.id;

  const deactivate = await admin.patch(`/api/departments/${state.departmentId}`, { isActive: false });
  assert.equal(deactivate.status, 409);
  assert.equal(deactivate.body.error.code, 'RECORD_IN_USE');

  const dept = await admin.get(`/api/departments/${state.departmentId}`);
  expectOk(dept);
  assert.equal(dept.body.data.department.isActive, true, 'department must remain active after a refused deactivation');
});
