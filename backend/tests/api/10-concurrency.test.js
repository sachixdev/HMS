// Integration tests: concurrency. Multiple receptionists and clinicians work at the
// same time against the same test database and engine. Verifies that per-department
// locks, MySQL row locks and the C++ heap keep state consistent: unique tokens and
// arrival sequences, no patient called twice, no duplicate active entries and no
// double-booked appointment slots.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import {
  ACCOUNTS, createTestApp, expectOk, loggedInClient, nextWeekdayDate, startEngine, stopAll,
} from './helpers.js';

const app = createTestApp();
const state = { patients: [] };
let phoneSeq = 0;
const nextPhone = () => `4${String(200000000 + (Date.now() % 100000) * 10 + (phoneSeq += 1)).slice(0, 9)}`;
const WORDS = ['Alpha', 'Bravo', 'Charlie', 'Delta', 'Echo', 'Foxtrot', 'Golf', 'Hotel', 'India', 'Juliet', 'Kilo', 'Lima', 'Mike', 'November', 'Oscar', 'Papa', 'Quebec', 'Romeo'];

before(async () => {
  await startEngine();
});

after(async () => {
  await stopAll();
});

async function registerPatients(reception, count, offset) {
  const created = [];
  for (let i = 0; i < count; i += 1) {
    const n = offset + i;
    const res = await reception.post('/api/patients', {
      fullName: `Concurrent Patient ${WORDS[n % WORDS.length]}${String.fromCharCode(65 + Math.floor(n / WORDS.length))}`,
      dateOfBirth: '1993-08-08',
      gender: 'OTHER',
      phone: nextPhone(),
    });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    created.push(res.body.data.patient);
  }
  return created;
}

test('concurrency setup: departments, doctor and fictional patients', async () => {
  const admin = await loggedInClient(app, ACCOUNTS.admin);
  const reception = await loggedInClient(app, ACCOUNTS.reception);

  for (const [key, code, name] of [['conc', 'CONC', 'Concurrent Clinic'], ['conp', 'CONP', 'Concurrent Priority Clinic']]) {
    const res = await admin.post('/api/departments', { code, name, location: `Test Block ${code}` });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    state[key] = res.body.data.department;
  }

  const doctor = await admin.post('/api/doctors', {
    fullName: 'Dr. Test Concurrent',
    email: 'conc.doctor@mediqueue.test',
    password: 'ConcPass123',
    departmentId: state.conc.id,
    specialization: 'Emergency Medicine',
    licenseNumber: 'DEMO-CONC-001',
    roomNumber: 'C-101',
  });
  assert.equal(doctor.status, 201, JSON.stringify(doctor.body));
  state.doctorId = doctor.body.data.doctor.id;
  const put = await admin.put(`/api/doctors/${state.doctorId}/schedules`, {
    schedules: [1, 2, 3, 4, 5].map((dayOfWeek) => ({ dayOfWeek, startTime: '09:00', endTime: '11:00', slotMinutes: 30 })),
  });
  assert.equal(put.status, 200, JSON.stringify(put.body));

  state.patients = await registerPatients(reception, 15, 0);
});

test('six simultaneous check-ins get unique tokens and arrival sequences, and the heap stays valid', async () => {
  const reception1 = await loggedInClient(app, ACCOUNTS.reception);
  const reception2 = await loggedInClient(app, ACCOUNTS.reception2);
  const admin = await loggedInClient(app, ACCOUNTS.admin);

  const patients = state.patients.slice(0, 6);
  const responses = await Promise.all(patients.map((p, i) => {
    const client = i % 2 === 0 ? reception1 : reception2;
    return client.post('/api/queue/check-in', { patientId: p.id, departmentId: state.conc.id, chiefComplaint: `Fictional concurrent check-in ${i + 1}` });
  }));

  for (const res of responses) {
    assert.equal(res.status, 201, JSON.stringify(res.body));
  }
  const entries = responses.map((r) => r.body.data.entry);
  const tokenIds = entries.map((e) => e.tokenId);
  const tokenNumbers = entries.map((e) => e.tokenNumber).sort((a, b) => a - b);
  const arrivals = entries.map((e) => e.arrivalSequence).sort((a, b) => a - b);

  assert.equal(new Set(tokenIds).size, 6, 'token ids must be unique');
  assert.deepEqual(tokenNumbers, [1, 2, 3, 4, 5, 6], 'token numbers must be a gap-free unique sequence');
  assert.equal(new Set(arrivals).size, 6, 'arrival sequences must be unique');
  assert.equal(new Set(entries.map((e) => e.patientId)).size, 6);

  const view = await reception1.get(`/api/queue/${state.conc.id}`);
  expectOk(view);
  assert.equal(view.body.data.waiting.length, 6);
  assert.equal(view.body.data.heap.size, 6);
  assert.equal(view.body.data.heap.valid, true);
  const viewArrivals = view.body.data.waiting.map((e) => e.arrivalSequence);
  assert.deepEqual(viewArrivals, [...viewArrivals].sort((a, b) => a - b), 'routine entries must be in strict arrival order');

  const stats = await admin.get('/api/dsa/stats');
  expectOk(stats);
  assert.equal(stats.body.data.inSync, true);
  state.concEntries = entries;
});

test('simultaneous duplicate check-in for the same patient creates exactly one active entry and one visit', async () => {
  const reception1 = await loggedInClient(app, ACCOUNTS.reception);
  const reception2 = await loggedInClient(app, ACCOUNTS.reception2);
  const admin = await loggedInClient(app, ACCOUNTS.admin);
  const patient = state.patients[6];

  const [a, b] = await Promise.all([
    reception1.post('/api/queue/check-in', { patientId: patient.id, departmentId: state.conc.id }),
    reception2.post('/api/queue/check-in', { patientId: patient.id, departmentId: state.conc.id }),
  ]);
  const statuses = [a.status, b.status].sort();
  assert.deepEqual(statuses, [201, 409], `one check-in must win and one must be rejected: ${a.status}/${b.status}`);
  const rejected = a.status === 409 ? a : b;
  assert.equal(rejected.body.error.code, 'DUPLICATE_ACTIVE_QUEUE_ENTRY');

  const visits = await reception1.get(`/api/patients/${patient.id}/visits`);
  expectOk(visits);
  assert.equal(visits.body.meta.total, 1, 'only the winning check-in may create a visit');

  const view = await reception1.get(`/api/queue/${state.conc.id}`);
  expectOk(view);
  assert.equal(view.body.data.waiting.length, 7);
  assert.equal(view.body.data.heap.valid, true);
  const stats = await admin.get('/api/dsa/stats');
  assert.equal(stats.body.data.inSync, true, 'heap and database counts must still match');
  state.concEntries.push((a.status === 201 ? a : b).body.data.entry);
});

test('two clinicians calling next at the same time never call the same patient twice', async () => {
  const doctor1 = await loggedInClient(app, ACCOUNTS.doctor);
  const doctor2 = await loggedInClient(app, ACCOUNTS.doctor2);
  const nurse = await loggedInClient(app, ACCOUNTS.nurse);
  const reception = await loggedInClient(app, ACCOUNTS.reception);
  const admin = await loggedInClient(app, ACCOUNTS.admin);

  const totalWaiting = 7;
  const firstTwo = await Promise.all([
    doctor1.post(`/api/queue/${state.conc.id}/call-next`, {}),
    doctor2.post(`/api/queue/${state.conc.id}/call-next`, {}),
  ]);
  for (const res of firstTwo) assert.equal(res.status, 200, JSON.stringify(res.body));
  const calledTokens = firstTwo.map((r) => r.body.data.entry.tokenId);
  assert.notEqual(calledTokens[0], calledTokens[1], 'two simultaneous call-next requests must return different patients');

  // Four more calls in parallel, then one final call for the last waiting patient.
  const nextFour = await Promise.all([
    doctor1.post(`/api/queue/${state.conc.id}/call-next`, {}),
    doctor2.post(`/api/queue/${state.conc.id}/call-next`, {}),
    nurse.post(`/api/queue/${state.conc.id}/call-next`, {}),
    doctor1.post(`/api/queue/${state.conc.id}/call-next`, {}),
  ]);
  for (const res of nextFour) assert.equal(res.status, 200, JSON.stringify(res.body));
  calledTokens.push(...nextFour.map((r) => r.body.data.entry.tokenId));

  const last = await doctor2.post(`/api/queue/${state.conc.id}/call-next`, {});
  assert.equal(last.status, 200, JSON.stringify(last.body));
  calledTokens.push(last.body.data.entry.tokenId);

  assert.equal(calledTokens.length, totalWaiting);
  assert.equal(new Set(calledTokens).size, totalWaiting, 'every patient must be called exactly once');
  const expectedTokens = state.concEntries.map((e) => e.tokenId).sort();
  assert.deepEqual([...calledTokens].sort(), expectedTokens, 'the called set must equal the checked-in set');

  const view = await reception.get(`/api/queue/${state.conc.id}`);
  expectOk(view);
  assert.equal(view.body.data.waiting.length, 0);
  assert.equal(view.body.data.heap.size, 0);
  assert.equal(view.body.data.called.length, totalWaiting);
  assert.equal(new Set(view.body.data.called.map((e) => e.tokenId)).size, totalWaiting, 'no duplicate called rows');
  assert.ok(view.body.data.called.every((e) => e.status === 'CALLED'));

  const empty = await doctor1.post(`/api/queue/${state.conc.id}/call-next`, {});
  assert.equal(empty.status, 409);
  assert.equal(empty.body.error.code, 'QUEUE_EMPTY');

  const stats = await admin.get('/api/dsa/stats');
  expectOk(stats);
  assert.equal(stats.body.data.inSync, true);
  assert.equal(stats.body.data.heapValid, true);
});

test('simultaneous priority changes on different entries and on the same entry keep the heap consistent', async () => {
  const reception = await loggedInClient(app, ACCOUNTS.reception);
  const doctor = await loggedInClient(app, ACCOUNTS.doctor);
  const nurse = await loggedInClient(app, ACCOUNTS.nurse);
  const admin = await loggedInClient(app, ACCOUNTS.admin);

  const patients = state.patients.slice(7, 11);
  const entries = [];
  for (const p of patients) {
    const res = await reception.post('/api/queue/check-in', { patientId: p.id, departmentId: state.conp.id });
    assert.equal(res.status, 201, JSON.stringify(res.body));
    entries.push(res.body.data.entry);
  }
  const [e1, e2, e3, e4] = entries;

  // Different entries escalated at the same time.
  const [u1, u2] = await Promise.all([
    doctor.patch(`/api/queue/entries/${e4.id}/priority`, { priorityLevel: 5, reason: 'Fictional concurrent escalation to critical' }),
    nurse.patch(`/api/queue/entries/${e3.id}/priority`, { priorityLevel: 4, reason: 'Fictional concurrent escalation to high' }),
  ]);
  assert.equal(u1.status, 200, JSON.stringify(u1.body));
  assert.equal(u2.status, 200, JSON.stringify(u2.body));
  assert.equal(u1.body.data.engine.movedUp, true);
  assert.equal(u2.body.data.engine.movedUp, true);

  let view = await reception.get(`/api/queue/${state.conp.id}`);
  expectOk(view);
  assert.deepEqual(view.body.data.waiting.map((e) => e.tokenId), [e4.tokenId, e3.tokenId, e1.tokenId, e2.tokenId]);
  assert.equal(view.body.data.heap.valid, true);

  // Same entry changed by two clinicians at the same time.
  const [s1, s2] = await Promise.all([
    doctor.patch(`/api/queue/entries/${e4.id}/priority`, { priorityLevel: 2, reason: 'Fictional concurrent change one' }),
    nurse.patch(`/api/queue/entries/${e4.id}/priority`, { priorityLevel: 3, reason: 'Fictional concurrent change two' }),
  ]);
  for (const res of [s1, s2]) assert.ok([200, 409].includes(res.status), `unexpected status ${res.status}: ${JSON.stringify(res.body)}`);
  assert.ok([s1, s2].some((r) => r.status === 200), 'at least one priority change must be applied');

  view = await reception.get(`/api/queue/${state.conp.id}`);
  expectOk(view);
  assert.equal(view.body.data.waiting.length, 4);
  assert.equal(view.body.data.heap.valid, true);
  const changed = view.body.data.waiting.find((e) => e.tokenId === e4.tokenId);
  assert.ok([2, 3].includes(changed.priorityLevel), `final priority must be one of the committed values, got ${changed.priorityLevel}`);
  const ordered = view.body.data.waiting.map((e) => ({ p: e.priorityLevel, a: e.arrivalSequence }));
  for (let i = 1; i < ordered.length; i += 1) {
    const prev = ordered[i - 1];
    const cur = ordered[i];
    assert.ok(prev.p > cur.p || (prev.p === cur.p && prev.a < cur.a), 'ordered list must stay valid after concurrent changes');
  }

  const stats = await admin.get('/api/dsa/stats');
  expectOk(stats);
  assert.equal(stats.body.data.inSync, true);
  assert.equal(stats.body.data.heapValid, true);

  // Clean up: cancel remaining waiting entries.
  for (const e of [e1, e2, e3, e4]) {
    const cancel = await reception.post(`/api/queue/entries/${e.id}/cancel`, { reason: 'Fictional concurrency test cleanup' });
    assert.equal(cancel.status, 200, JSON.stringify(cancel.body));
  }
  const finalStats = await admin.get('/api/dsa/stats');
  expectOk(finalStats);
  assert.equal(finalStats.body.data.inSync, true);
});

test('two receptionists booking the same appointment slot at the same time produce one booking and one conflict', async () => {
  const reception1 = await loggedInClient(app, ACCOUNTS.reception);
  const reception2 = await loggedInClient(app, ACCOUNTS.reception2);

  const date = nextWeekdayDate();
  const slots = await reception1.get(`/api/doctors/${state.doctorId}/slots?date=${date}`);
  expectOk(slots);
  assert.ok(slots.body.data.slots.length >= 2);
  const slot = slots.body.data.slots[0].time;

  const [a, b] = await Promise.all([
    reception1.post('/api/appointments', { patientId: state.patients[11].id, doctorId: state.doctorId, date, time: slot, reason: 'Fictional concurrent booking one' }),
    reception2.post('/api/appointments', { patientId: state.patients[12].id, doctorId: state.doctorId, date, time: slot, reason: 'Fictional concurrent booking two' }),
  ]);
  const statuses = [a.status, b.status].sort();
  assert.deepEqual(statuses, [201, 409], `one booking must win and one must conflict: ${a.status}/${b.status}`);
  const rejected = a.status === 409 ? a : b;
  assert.ok(['APPOINTMENT_OVERLAP', 'DUPLICATE_RECORD', 'CONFLICT'].includes(rejected.body.error.code));

  const list = await reception1.get(`/api/appointments?doctorId=${state.doctorId}&date=${date}`);
  expectOk(list);
  assert.equal(list.body.meta.total, 1, 'only one active appointment may exist for the slot');
  assert.equal(list.body.data.appointments[0].time, slot);

  // A second slot still books normally.
  const second = await reception2.post('/api/appointments', {
    patientId: state.patients[13].id, doctorId: state.doctorId, date, time: slots.body.data.slots[1].time,
  });
  assert.equal(second.status, 201, JSON.stringify(second.body));
});
