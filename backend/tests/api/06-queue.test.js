// Integration tests: the complete queue workflow driven by the real C++ Max Heap.
// Covers check-in, FIFO tie-breaking, priority escalation/de-escalation, call-next,
// consultation start/complete, requeue, transfer, cancel, empty queue and history.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { ACCOUNTS, createTestApp, expectOk, loggedInClient, startEngine, stopAll } from './helpers.js';

const app = createTestApp();
const state = { patients: [] };
let phoneSeq = 0;
const nextPhone = () => `7${String(500000000 + (Date.now() % 100000) * 10 + (phoneSeq += 1)).slice(0, 9)}`;

before(async () => {
  await startEngine();
});

after(async () => {
  await stopAll();
});

const PATIENT_LABELS = ['Alpha', 'Bravo', 'Charlie', 'Delta', 'Echo', 'Foxtrot', 'Golf', 'Hotel', 'India', 'Juliet', 'Kilo', 'Lima'];

async function registerPatient(reception, label) {
  const res = await reception.post('/api/patients', {
    fullName: `Queue Patient ${label}`,
    dateOfBirth: '1991-03-15',
    gender: 'OTHER',
    phone: nextPhone(),
  });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return res.body.data.patient;
}

async function createDepartment(admin, code, name) {
  const res = await admin.post('/api/departments', { code, name, location: `Test Block ${code}` });
  assert.equal(res.status, 201, JSON.stringify(res.body));
  return res.body.data.department;
}

test('queue workflow setup: departments and fictional patients', async () => {
  const admin = await loggedInClient(app, ACCOUNTS.admin);
  const reception = await loggedInClient(app, ACCOUNTS.reception);
  state.qlab = await createDepartment(admin, 'QLAB', 'Queue Lab');
  state.qtrf = await createDepartment(admin, 'QTRF', 'Queue Transfer Target');
  state.fifo = await createDepartment(admin, 'FIFO', 'FIFO Test Clinic');
  state.crit = await createDepartment(admin, 'CRIT', 'Critical Arrival Clinic');
  for (const label of PATIENT_LABELS) {
    state.patients.push(await registerPatient(reception, label));
  }
});

test('check-in creates a WAITING entry at routine priority, rejects duplicates and does not create a second visit', async () => {
  const reception = await loggedInClient(app, ACCOUNTS.reception);
  const [p1] = state.patients;

  const first = await reception.post('/api/queue/check-in', {
    patientId: p1.id, departmentId: state.qlab.id, chiefComplaint: 'Fictional mild fever',
  });
  assert.equal(first.status, 201, JSON.stringify(first.body));
  const entry = first.body.data.entry;
  assert.equal(entry.status, 'WAITING');
  assert.equal(entry.priorityLevel, 1);
  assert.equal(entry.tokenNumber, 1);
  assert.match(entry.tokenId, /^QLAB-\d{8}-001$/);
  assert.equal(entry.patientId, p1.id);
  assert.equal(first.body.data.reconciled, false);
  assert.equal(first.body.data.patient.fullName, p1.fullName);

  const visitsBefore = await reception.get(`/api/patients/${p1.id}/visits`);
  const beforeTotal = visitsBefore.body.meta.total;

  const duplicate = await reception.post('/api/queue/check-in', { patientId: p1.id, departmentId: state.qlab.id });
  assert.equal(duplicate.status, 409);
  assert.equal(duplicate.body.error.code, 'DUPLICATE_ACTIVE_QUEUE_ENTRY');

  const visitsAfter = await reception.get(`/api/patients/${p1.id}/visits`);
  assert.equal(visitsAfter.body.meta.total, beforeTotal, 'a refused duplicate check-in must not create a visit');
  state.p1 = { patient: p1, entry };
});

test('three routine entries are served FIFO, and a later escalation is executed by the C++ heap', async () => {
  const reception = await loggedInClient(app, ACCOUNTS.reception);
  const nurse = await loggedInClient(app, ACCOUNTS.nurse);
  const doctor = await loggedInClient(app, ACCOUNTS.doctor);

  const second = await reception.post('/api/queue/check-in', { patientId: state.patients[1].id, departmentId: state.qlab.id });
  const third = await reception.post('/api/queue/check-in', { patientId: state.patients[2].id, departmentId: state.qlab.id });
  assert.equal(second.status, 201, JSON.stringify(second.body));
  assert.equal(third.status, 201, JSON.stringify(third.body));
  const e1 = state.p1.entry;
  const e2 = second.body.data.entry;
  const e3 = third.body.data.entry;
  assert.deepEqual([e1.tokenNumber, e2.tokenNumber, e3.tokenNumber], [1, 2, 3]);
  assert.ok(e1.arrivalSequence < e2.arrivalSequence && e2.arrivalSequence < e3.arrivalSequence, 'arrival sequence must increase');

  const view1 = await reception.get(`/api/queue/${state.qlab.id}`);
  expectOk(view1);
  assert.equal(view1.body.data.department.code, 'QLAB');
  assert.deepEqual(view1.body.data.waiting.map((e) => e.tokenNumber), [1, 2, 3], 'equal priority must be ordered by arrival (FIFO)');
  assert.equal(view1.body.data.heap.size, 3);
  assert.equal(view1.body.data.heap.valid, true);

  // Non-destructive "next" preview points at the FIFO head.
  const next = await reception.get(`/api/queue/${state.qlab.id}/next`);
  expectOk(next);
  assert.equal(next.body.data.next.tokenId, e1.tokenId);

  // Escalate the third patient from Routine (1) to Critical (5).
  const escalate = await nurse.patch(`/api/queue/entries/${e3.id}/priority`, {
    priorityLevel: 5,
    reason: 'Fictional chest pain requiring immediate review',
  });
  assert.equal(escalate.status, 200, JSON.stringify(escalate.body));
  const data = escalate.body.data;
  assert.equal(data.previousPriority, 1);
  assert.equal(data.priorityLevel, 5);
  assert.equal(data.changeType, 'ESCALATION');
  assert.ok(data.engine, 'engine details must be returned for a WAITING entry');
  assert.equal(data.engine.movedUp, true);
  assert.equal(data.engine.position, 0, 'escalated entry must sift up to the root');
  assert.equal(data.engine.previousPosition, 2);
  assert.equal(data.engine.heapSize, 3);
  assert.ok(Array.isArray(data.engine.trace.steps) && data.engine.trace.steps.length > 0, 'real trace steps expected');

  // Setting the same priority again is a conflict; invalid values are rejected.
  const same = await nurse.patch(`/api/queue/entries/${e3.id}/priority`, { priorityLevel: 5, reason: 'No actual change here' });
  assert.equal(same.status, 409);
  const invalid = await nurse.patch(`/api/queue/entries/${e3.id}/priority`, { priorityLevel: 6, reason: 'Out of range value' });
  assert.equal(invalid.status, 400);
  const shortReason = await nurse.patch(`/api/queue/entries/${e3.id}/priority`, { priorityLevel: 4, reason: 'abc' });
  assert.equal(shortReason.status, 400);

  const view2 = await reception.get(`/api/queue/${state.qlab.id}`);
  assert.deepEqual(view2.body.data.waiting.map((e) => e.tokenNumber), [3, 1, 2], 'critical patient must be first');
  assert.equal(view2.body.data.waiting[0].priorityLevel, 5);

  // Calling the next patient extracts the critical patient from the heap.
  const call1 = await doctor.post(`/api/queue/${state.qlab.id}/call-next`, {});
  assert.equal(call1.status, 200, JSON.stringify(call1.body));
  assert.equal(call1.body.data.entry.tokenId, e3.tokenId);
  assert.equal(call1.body.data.entry.status, 'CALLED');
  assert.equal(call1.body.data.heapSize, 2);
  assert.ok(call1.body.data.trace, 'call-next must return the extraction trace');
  const call2 = await doctor.post(`/api/queue/${state.qlab.id}/call-next`, {});
  assert.equal(call2.status, 200, JSON.stringify(call2.body));
  assert.equal(call2.body.data.entry.tokenId, e1.tokenId, 'FIFO head among the remaining routine entries must be next');
  state.e1 = e1;
  state.e3 = e3;
  state.e2 = e2;

  const view3 = await reception.get(`/api/queue/${state.qlab.id}`);
  assert.deepEqual(view3.body.data.waiting.map((e) => e.tokenId), [e2.tokenId]);
  assert.deepEqual(view3.body.data.called.map((e) => e.tokenId).sort(), [e1.tokenId, e3.tokenId].sort());
});

test('consultation lifecycle: start, invalid repeat, complete with a consultation note, priority locked afterwards', async () => {
  const doctor = await loggedInClient(app, ACCOUNTS.doctor);
  const nurse = await loggedInClient(app, ACCOUNTS.nurse);
  const { e1 } = state;

  const start = await doctor.post(`/api/queue/entries/${e1.id}/start-consultation`, {});
  assert.equal(start.status, 200, JSON.stringify(start.body));
  assert.equal(start.body.data.entry.status, 'IN_CONSULTATION');

  const startAgain = await doctor.post(`/api/queue/entries/${e1.id}/start-consultation`, {});
  assert.equal(startAgain.status, 409);
  assert.equal(startAgain.body.error.code, 'INVALID_STATUS_TRANSITION');

  const complete = await doctor.post(`/api/queue/entries/${e1.id}/complete`, { notes: 'Fictional consultation: reassurance and review in one week.' });
  assert.equal(complete.status, 200, JSON.stringify(complete.body));
  assert.equal(complete.body.data.entry.status, 'COMPLETED');
  assert.ok(complete.body.data.entry.completionTime);

  const completedAgain = await doctor.post(`/api/queue/entries/${e1.id}/complete`, {});
  assert.equal(completedAgain.status, 409);

  const lockedPriority = await nurse.patch(`/api/queue/entries/${e1.id}/priority`, { priorityLevel: 2, reason: 'Changing a completed entry' });
  assert.equal(lockedPriority.status, 409);
  assert.equal(lockedPriority.body.error.code, 'INVALID_STATUS_TRANSITION');

  const records = await doctor.get(`/api/records?visitId=${e1.visitId}`);
  expectOk(records);
  assert.equal(records.body.meta.total, 1, 'completing with notes must create one consultation note');
  assert.equal(records.body.data.records[0].recordType, 'CONSULTATION_NOTE');
  assert.match(records.body.data.records[0].content, /Fictional consultation/);
});

test('requeue returns a called patient to the heap with the original arrival sequence', async () => {
  const doctor = await loggedInClient(app, ACCOUNTS.doctor);
  const reception = await loggedInClient(app, ACCOUNTS.reception);
  const { e3, e2 } = state;

  const requeue = await doctor.post(`/api/queue/entries/${e3.id}/requeue`, {});
  assert.equal(requeue.status, 200, JSON.stringify(requeue.body));
  assert.equal(requeue.body.data.entry.status, 'WAITING');
  assert.equal(requeue.body.data.entry.arrivalSequence, e3.arrivalSequence, 'original arrival sequence must be preserved');
  assert.equal(requeue.body.data.entry.priorityLevel, 5);

  const view = await reception.get(`/api/queue/${state.qlab.id}`);
  assert.deepEqual(view.body.data.waiting.map((e) => e.tokenId), [e3.tokenId, e2.tokenId], 'priority 5 ahead of routine');
  assert.equal(view.body.data.heap.valid, true);

  const requeueWaiting = await doctor.post(`/api/queue/entries/${e2.id}/requeue`, {});
  assert.equal(requeueWaiting.status, 409, 'only CALLED entries can be requeued');
});

test('transfer moves a waiting patient to another department heap and keeps priority', async () => {
  const reception = await loggedInClient(app, ACCOUNTS.reception);
  const nurse = await loggedInClient(app, ACCOUNTS.nurse);
  const { e2 } = state;

  const escalate = await nurse.patch(`/api/queue/entries/${e2.id}/priority`, { priorityLevel: 3, reason: 'Fictional moderate severity for transfer test' });
  assert.equal(escalate.status, 200, JSON.stringify(escalate.body));
  assert.equal(escalate.body.data.changeType, 'ESCALATION');

  const transfer = await reception.post(`/api/queue/entries/${e2.id}/transfer`, {
    toDepartmentId: state.qtrf.id,
    reason: 'Fictional specialist review required',
  });
  assert.equal(transfer.status, 200, JSON.stringify(transfer.body));
  assert.equal(transfer.body.data.from.entry.status, 'TRANSFERRED');
  assert.equal(transfer.body.data.entry.status, 'WAITING');
  assert.equal(transfer.body.data.entry.departmentId, state.qtrf.id);
  assert.equal(transfer.body.data.entry.priorityLevel, 3, 'priority must be preserved on transfer');
  assert.match(transfer.body.data.entry.tokenId, /^QTRF-\d{8}-001$/);
  state.transferred = transfer.body.data.entry;

  const source = await reception.get(`/api/queue/${state.qlab.id}`);
  assert.ok(!source.body.data.waiting.some((e) => e.tokenId === e2.tokenId), 'source heap must no longer contain the entry');
  const target = await reception.get(`/api/queue/${state.qtrf.id}`);
  expectOk(target);
  assert.equal(target.body.data.waiting.length, 1);
  assert.equal(target.body.data.waiting[0].tokenId, state.transferred.tokenId);
  assert.equal(target.body.data.heap.size, 1);
  assert.equal(target.body.data.heap.valid, true);

  const transferAgain = await reception.post(`/api/queue/entries/${e2.id}/transfer`, {
    toDepartmentId: state.fifo.id, reason: 'Fictional invalid second transfer',
  });
  assert.equal(transferAgain.status, 409);
  assert.equal(transferAgain.body.error.code, 'INVALID_STATUS_TRANSITION');
});

test('cancel removes the last waiting entry, the heap becomes empty and call-next reports QUEUE_EMPTY; history is recorded', async () => {
  const reception = await loggedInClient(app, ACCOUNTS.reception);
  const doctor = await loggedInClient(app, ACCOUNTS.doctor);
  const { e3 } = state;

  const cancel = await reception.post(`/api/queue/entries/${e3.id}/cancel`, { reason: 'Fictional patient left without being seen' });
  assert.equal(cancel.status, 200, JSON.stringify(cancel.body));
  assert.equal(cancel.body.data.entry.status, 'CANCELLED');

  const cancelAgain = await reception.post(`/api/queue/entries/${e3.id}/cancel`, { reason: 'Duplicate cancel attempt' });
  assert.equal(cancelAgain.status, 409);

  const view = await reception.get(`/api/queue/${state.qlab.id}`);
  expectOk(view);
  assert.equal(view.body.data.waiting.length, 0);
  assert.equal(view.body.data.waitingCount, 0);
  assert.equal(view.body.data.heap.size, 0);

  const empty = await doctor.post(`/api/queue/${state.qlab.id}/call-next`, {});
  assert.equal(empty.status, 409);
  assert.equal(empty.body.error.code, 'QUEUE_EMPTY');

  const history = await doctor.get(`/api/queue/entries/${e3.id}/history`);
  expectOk(history);
  assert.equal(history.body.data.entry.id, e3.id);
  const types = history.body.data.history.map((h) => h.changeType);
  assert.ok(types.includes('INITIAL_ASSIGNMENT'), `expected initial assignment in ${types.join(', ')}`);
  assert.ok(types.includes('ESCALATION'), `expected escalation in ${types.join(', ')}`);
  assert.ok(history.body.data.history.some((h) => h.newPriority === 5 && h.reason.includes('Fictional chest pain')));
});

test('FIFO tie-breaking after escalation and de-escalation: earlier arrival wins among equal priorities', async () => {
  const reception = await loggedInClient(app, ACCOUNTS.reception);
  const doctor = await loggedInClient(app, ACCOUNTS.doctor);
  const [pA, pB, pC] = state.patients.slice(3, 6);

  const a = (await reception.post('/api/queue/check-in', { patientId: pA.id, departmentId: state.fifo.id })).body.data.entry;
  const b = (await reception.post('/api/queue/check-in', { patientId: pB.id, departmentId: state.fifo.id })).body.data.entry;
  const c = (await reception.post('/api/queue/check-in', { patientId: pC.id, departmentId: state.fifo.id })).body.data.entry;

  const escalate = async (entry, level) => {
    const res = await doctor.patch(`/api/queue/entries/${entry.id}/priority`, { priorityLevel: level, reason: `Fictional test priority change to ${level}` });
    assert.equal(res.status, 200, JSON.stringify(res.body));
    return res.body.data;
  };

  const escC = await escalate(c, 4);
  assert.equal(escC.engine.movedUp, true);
  const escB = await escalate(b, 4);
  assert.equal(escB.engine.movedUp, true);
  assert.equal(escB.engine.position, 0, 'equal priority 4: B arrived before C, so B takes the root');

  let view = await reception.get(`/api/queue/${state.fifo.id}`);
  assert.deepEqual(view.body.data.waiting.map((e) => e.tokenId), [b.tokenId, c.tokenId, a.tokenId], 'priority 4 first; B arrived before C');

  // De-escalate B back to routine: it must sift down behind A (same priority, earlier arrival).
  const deEscB = await escalate(b, 1);
  assert.equal(deEscB.changeType, 'DE-ESCALATION');
  assert.equal(deEscB.engine.movedUp, false);

  view = await reception.get(`/api/queue/${state.fifo.id}`);
  assert.deepEqual(view.body.data.waiting.map((e) => e.tokenId), [c.tokenId, a.tokenId, b.tokenId], 'C (4), then A before B (both 1)');
  assert.equal(view.body.data.heap.valid, true);

  const call = await doctor.post(`/api/queue/${state.fifo.id}/call-next`, {});
  assert.equal(call.status, 200, JSON.stringify(call.body));
  assert.equal(call.body.data.entry.tokenId, c.tokenId);
  // Clean up so later recovery tests see a settled database.
  const complete = await doctor.post(`/api/queue/entries/${c.id}/complete`, {});
  assert.equal(complete.status, 200);
  const cancelA = await reception.post(`/api/queue/entries/${a.id}/cancel`, { reason: 'Fictional FIFO test cleanup' });
  const cancelB = await reception.post(`/api/queue/entries/${b.id}/cancel`, { reason: 'Fictional FIFO test cleanup' });
  assert.equal(cancelA.status, 200);
  assert.equal(cancelB.status, 200);
});

test('a critical patient arriving during an ongoing consultation is called next without interrupting the consultation', async () => {
  const reception = await loggedInClient(app, ACCOUNTS.reception);
  const doctor = await loggedInClient(app, ACCOUNTS.doctor);
  const nurse = await loggedInClient(app, ACCOUNTS.nurse);
  const [p1, p2, p3] = state.patients.slice(6, 9);

  const a = (await reception.post('/api/queue/check-in', { patientId: p1.id, departmentId: state.crit.id })).body.data.entry;
  const b = (await reception.post('/api/queue/check-in', { patientId: p2.id, departmentId: state.crit.id })).body.data.entry;

  const callA = await doctor.post(`/api/queue/${state.crit.id}/call-next`, {});
  assert.equal(callA.status, 200, JSON.stringify(callA.body));
  assert.equal(callA.body.data.entry.tokenId, a.tokenId);
  const startA = await doctor.post(`/api/queue/entries/${a.id}/start-consultation`, {});
  assert.equal(startA.status, 200, JSON.stringify(startA.body));

  // Critical patient arrives later while the doctor is still in consultation.
  const c = (await reception.post('/api/queue/check-in', { patientId: p3.id, departmentId: state.crit.id })).body.data.entry;
  const esc = await nurse.patch(`/api/queue/entries/${c.id}/priority`, {
    priorityLevel: 5, reason: 'Fictional emergency arriving during a consultation',
  });
  assert.equal(esc.status, 200, JSON.stringify(esc.body));
  assert.equal(esc.body.data.engine.position, 0);

  const view = await reception.get(`/api/queue/${state.crit.id}`);
  expectOk(view);
  assert.deepEqual(view.body.data.waiting.map((e) => e.tokenId), [c.tokenId, b.tokenId], 'critical patient must lead the waiting heap');
  assert.equal(view.body.data.inConsultation.length, 1);
  assert.equal(view.body.data.inConsultation[0].tokenId, a.tokenId, 'ongoing consultation must not be interrupted automatically');
  assert.equal(view.body.data.inConsultation[0].status, 'IN_CONSULTATION');

  const callC = await doctor.post(`/api/queue/${state.crit.id}/call-next`, {});
  assert.equal(callC.status, 200, JSON.stringify(callC.body));
  assert.equal(callC.body.data.entry.tokenId, c.tokenId, 'critical patient is called next');
  assert.equal(callC.body.data.entry.status, 'CALLED');

  const viewAfter = await reception.get(`/api/queue/${state.crit.id}`);
  assert.equal(viewAfter.body.data.inConsultation[0].tokenId, a.tokenId, 'doctor finishes the current consultation first');
  assert.ok(viewAfter.body.data.called.some((e) => e.tokenId === c.tokenId));
  assert.deepEqual(viewAfter.body.data.waiting.map((e) => e.tokenId), [b.tokenId]);

  // Clean up: complete both consultations and cancel the routine waiting entry.
  assert.equal((await doctor.post(`/api/queue/entries/${a.id}/complete`, { notes: 'Fictional completed consultation A' })).status, 200);
  assert.equal((await doctor.post(`/api/queue/entries/${c.id}/complete`, { notes: 'Fictional completed consultation C' })).status, 200);
  assert.equal((await reception.post(`/api/queue/entries/${b.id}/cancel`, { reason: 'Fictional test cleanup cancel' })).status, 200);
});
