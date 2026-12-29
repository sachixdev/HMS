// Integration tests: appointment booking, conflict prevention, reschedule, cancel, check-in, no-show.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { ACCOUNTS, createTestApp, expectOk, loggedInClient, nextWeekdayDate, startEngine, stopAll } from './helpers.js';

const app = createTestApp();
const state = {};
let phoneSeq = 0;
const nextPhone = () => `8${String(600000000 + (Date.now() % 100000) * 10 + (phoneSeq += 1)).slice(0, 9)}`;

before(async () => {
  await startEngine();
});

after(async () => {
  await stopAll();
});

test('booking setup: department, doctor with schedule and two fictional patients', async () => {
  const admin = await loggedInClient(app, ACCOUNTS.admin);
  const reception = await loggedInClient(app, ACCOUNTS.reception);

  const dept = await admin.post('/api/departments', { code: 'APPT', name: 'Appointment Clinic', location: 'Block A' });
  assert.equal(dept.status, 201, JSON.stringify(dept.body));
  state.departmentId = dept.body.data.department.id;

  const doctor = await admin.post('/api/doctors', {
    fullName: 'Dr. Test Appointment',
    email: 'appt.doctor@mediqueue.test',
    password: 'ApptPass123',
    departmentId: state.departmentId,
    specialization: 'Family Medicine',
    licenseNumber: 'DEMO-APPT-001',
    roomNumber: 'A-101',
  });
  assert.equal(doctor.status, 201, JSON.stringify(doctor.body));
  state.doctorId = doctor.body.data.doctor.id;

  const put = await admin.put(`/api/doctors/${state.doctorId}/schedules`, {
    schedules: [1, 2, 3, 4, 5].map((dayOfWeek) => ({ dayOfWeek, startTime: '09:00', endTime: '11:00', slotMinutes: 30 })),
  });
  assert.equal(put.status, 200, JSON.stringify(put.body));

  const p1 = await reception.post('/api/patients', { fullName: 'Appointment Patient One', dateOfBirth: '1990-02-20', gender: 'MALE', phone: nextPhone() });
  const p2 = await reception.post('/api/patients', { fullName: 'Appointment Patient Two', dateOfBirth: '1985-07-07', gender: 'FEMALE', phone: nextPhone() });
  assert.equal(p1.status, 201);
  assert.equal(p2.status, 201);
  state.patient1 = p1.body.data.patient.id;
  state.patient2 = p2.body.data.patient.id;
  state.date = nextWeekdayDate();
});

test('receptionist books an appointment using a real free slot; the same slot cannot be double-booked', async () => {
  const reception = await loggedInClient(app, ACCOUNTS.reception);
  const slotsRes = await reception.get(`/api/doctors/${state.doctorId}/slots?date=${state.date}`);
  expectOk(slotsRes);
  const slots = slotsRes.body.data.slots;
  assert.ok(slots.length >= 4);
  state.slots = slots;

  const book = await reception.post('/api/appointments', {
    patientId: state.patient1,
    doctorId: state.doctorId,
    date: state.date,
    time: slots[0].time,
    reason: 'Fictional annual review',
  });
  assert.equal(book.status, 201, JSON.stringify(book.body));
  const appt = book.body.data.appointment;
  assert.match(appt.appointmentCode, /^APT-\d+$/);
  assert.equal(appt.status, 'BOOKED');
  assert.equal(appt.time, slots[0].time);
  assert.equal(appt.patientId, state.patient1);
  assert.equal(appt.doctorId, state.doctorId);
  state.appointmentId = appt.id;

  // The slot is no longer offered.
  const afterBook = await reception.get(`/api/doctors/${state.doctorId}/slots?date=${state.date}`);
  assert.ok(!afterBook.body.data.slots.some((s) => s.time === slots[0].time), 'booked slot must be hidden');

  // Same slot for another patient is rejected.
  const overlap = await reception.post('/api/appointments', {
    patientId: state.patient2,
    doctorId: state.doctorId,
    date: state.date,
    time: slots[0].time,
  });
  assert.equal(overlap.status, 409, JSON.stringify(overlap.body));
  assert.ok(['APPOINTMENT_OVERLAP', 'DUPLICATE_RECORD', 'CONFLICT'].includes(overlap.body.error.code));

  // A time that is not on the schedule is rejected.
  const offGrid = await reception.post('/api/appointments', {
    patientId: state.patient2, doctorId: state.doctorId, date: state.date, time: '09:10',
  });
  assert.ok(offGrid.status >= 400 && offGrid.status < 500, `expected client error, got ${offGrid.status}`);

  const list = await reception.get(`/api/appointments?doctorId=${state.doctorId}&date=${state.date}`);
  expectOk(list);
  assert.equal(list.body.meta.total, 1);
  assert.equal(list.body.data.appointments[0].id, appt.id);
});

test('an unavailable doctor cannot receive new bookings', async () => {
  const admin = await loggedInClient(app, ACCOUNTS.admin);
  const reception = await loggedInClient(app, ACCOUNTS.reception);
  await admin.patch(`/api/doctors/${state.doctorId}`, { isAvailable: false });
  try {
    const res = await reception.post('/api/appointments', {
      patientId: state.patient2, doctorId: state.doctorId, date: state.date, time: state.slots[1].time,
    });
    assert.equal(res.status, 409);
  } finally {
    await admin.patch(`/api/doctors/${state.doctorId}`, { isAvailable: true });
  }
});

test('reschedule moves the appointment to a free slot and requires a reason', async () => {
  const reception = await loggedInClient(app, ACCOUNTS.reception);
  const noReason = await reception.patch(`/api/appointments/${state.appointmentId}/reschedule`, {
    date: state.date, time: state.slots[1].time,
  });
  assert.equal(noReason.status, 400);

  const res = await reception.patch(`/api/appointments/${state.appointmentId}/reschedule`, {
    date: state.date, time: state.slots[1].time, reason: 'Patient requested a later fictional slot',
  });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(res.body.data.appointment.time, state.slots[1].time);
  assert.equal(res.body.data.appointment.status, 'BOOKED');

  // The original slot is free again.
  const slots = await reception.get(`/api/doctors/${state.doctorId}/slots?date=${state.date}`);
  assert.ok(slots.body.data.slots.some((s) => s.time === state.slots[0].time));
});

test('cancelling frees the slot; a cancelled appointment cannot be cancelled again or checked in', async () => {
  const reception = await loggedInClient(app, ACCOUNTS.reception);
  const cancel = await reception.post(`/api/appointments/${state.appointmentId}/cancel`, { reason: 'Fictional patient cancelled' });
  assert.equal(cancel.status, 200, JSON.stringify(cancel.body));
  assert.equal(cancel.body.data.appointment.status, 'CANCELLED');
  assert.equal(cancel.body.data.appointment.cancellationReason, 'Fictional patient cancelled');

  const again = await reception.post(`/api/appointments/${state.appointmentId}/cancel`, { reason: 'Fictional duplicate cancel' });
  assert.equal(again.status, 409);
  assert.equal(again.body.error.code, 'INVALID_STATUS_TRANSITION');

  const checkIn = await reception.post(`/api/appointments/${state.appointmentId}/check-in`, {});
  assert.equal(checkIn.status, 409);
  assert.equal(checkIn.body.error.code, 'INVALID_STATUS_TRANSITION');

  const slots = await reception.get(`/api/doctors/${state.doctorId}/slots?date=${state.date}`);
  assert.ok(slots.body.data.slots.some((s) => s.time === state.slots[1].time), 'cancelled slot must be bookable again');
});

test('checking in a booked appointment creates the visit and a queue token exactly once', async () => {
  const reception = await loggedInClient(app, ACCOUNTS.reception);
  const book = await reception.post('/api/appointments', {
    patientId: state.patient2, doctorId: state.doctorId, date: state.date, time: state.slots[1].time, reason: 'Fictional follow-up',
  });
  assert.equal(book.status, 201, JSON.stringify(book.body));
  state.appointmentId2 = book.body.data.appointment.id;

  const checkIn = await reception.post(`/api/appointments/${state.appointmentId2}/check-in`, {});
  assert.equal(checkIn.status, 200, JSON.stringify(checkIn.body));
  const result = checkIn.body.data;
  assert.equal(result.appointment.status, 'CHECKED_IN');
  assert.ok(result.visit && result.visit.id, 'visit must be created');
  assert.equal(result.visit.patientId, state.patient2);
  assert.equal(result.queue.entry.status, 'WAITING');
  assert.equal(result.queue.entry.departmentId, state.departmentId);
  assert.match(result.queue.entry.tokenId, /^APPT-\d{8}-\d{3}$/);
  assert.equal(result.queue.entry.tokenNumber, 1);
  state.visitId = result.visit.id;
  state.tokenId = result.queue.entry.tokenId;
  state.queueEntryId = result.queue.entry.id;

  const twice = await reception.post(`/api/appointments/${state.appointmentId2}/check-in`, {});
  assert.equal(twice.status, 409, JSON.stringify(twice.body));

  // The queue view shows the checked-in token.
  const queue = await reception.get(`/api/queue/${state.departmentId}`);
  expectOk(queue);
  assert.equal(queue.body.data.waiting.length, 1, 'the checked-in appointment is the only waiting entry in this department');
  assert.ok(queue.body.data.waiting.some((e) => e.tokenId === state.tokenId));
});

test('no-show is refused before the appointment time has passed', async () => {
  const reception = await loggedInClient(app, ACCOUNTS.reception);
  const book = await reception.post('/api/appointments', {
    patientId: state.patient1, doctorId: state.doctorId, date: state.date, time: state.slots[2].time,
  });
  assert.equal(book.status, 201, JSON.stringify(book.body));
  const noShow = await reception.post(`/api/appointments/${book.body.data.appointment.id}/no-show`, {});
  assert.equal(noShow.status, 409, JSON.stringify(noShow.body));
  assert.equal(noShow.body.error.code, 'CONFLICT');
});
