// Integration tests: persistence and recovery when the C++ engine crashes or is restarted.
// Verifies that MySQL stays authoritative, the scheduler blocks unsafe operations during
// recovery, departmental heaps rebuild correctly, and normal scheduling resumes afterwards.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import {
  ACCOUNTS, createTestApp, expectOk, loggedInClient, startEngine, stopAll, waitForEngineReady,
} from './helpers.js';
import { engineService } from '../../src/services/engine.service.js';

const app = createTestApp();
const state = {};
let phoneSeq = 0;
const nextPhone = () => `6${String(400000000 + (Date.now() % 100000) * 10 + (phoneSeq += 1)).slice(0, 9)}`;

after(async () => {
  await stopAll();
});

function departmentStats(stats, departmentId) {
  return stats.departments.find((d) => d.departmentId === departmentId);
}

test('engine start/reconcile leaves every department heap in sync with MySQL', async () => {
  const admin = await loggedInClient(app, ACCOUNTS.admin);
  const reception = await loggedInClient(app, ACCOUNTS.reception);

  await startEngine();

  const dept = await admin.post('/api/departments', { code: 'RECV', name: 'Recovery Clinic', location: 'Test Block RECV' });
  assert.equal(dept.status, 201, JSON.stringify(dept.body));
  state.departmentId = dept.body.data.department.id;

  const patients = [];
  for (const label of ['One', 'Two']) {
    const p = await reception.post('/api/patients', {
      fullName: `Recovery Patient ${label}`, dateOfBirth: '1980-01-01', gender: 'OTHER', phone: nextPhone(),
    });
    assert.equal(p.status, 201);
    patients.push(p.body.data.patient);
  }
  state.patients = patients;

  state.e1 = (await reception.post('/api/queue/check-in', { patientId: patients[0].id, departmentId: state.departmentId })).body.data.entry;
  state.e2 = (await reception.post('/api/queue/check-in', { patientId: patients[1].id, departmentId: state.departmentId })).body.data.entry;
  assert.equal(state.e1.status, 'WAITING');

  const stats = await admin.get('/api/dsa/stats');
  expectOk(stats);
  assert.equal(stats.body.data.inSync, true);
  assert.equal(stats.body.data.heapValid, true);
  const recv = departmentStats(stats.body.data, state.departmentId);
  assert.equal(recv.engineSize, 2);
  assert.equal(recv.dbWaiting, 2);
  assert.equal(recv.valid, true);
});

test('simulated C++ crash: scheduling endpoints are blocked with 503 while the engine recovers', async () => {
  const reception = await loggedInClient(app, ACCOUNTS.reception);
  const doctor = await loggedInClient(app, ACCOUNTS.doctor);
  const originalDelay = engineService.restartDelayMs;
  engineService.restartDelayMs = 1500; // keep the engine in "recovering" long enough to observe the block
  try {
    const crashed = engineService.simulateCrash();
    assert.equal(crashed, true, 'a running engine child must be killable');
    await new Promise((resolve) => setTimeout(resolve, 120)); // let the exit handler run

    const status = engineService.getStatus();
    assert.ok(['recovering', 'unavailable', 'starting'].includes(status.state), `unexpected engine state: ${status.state}`);

    const view = await reception.get(`/api/queue/${state.departmentId}`);
    assert.equal(view.status, 503, JSON.stringify(view.body));
    assert.equal(view.body.error.code, 'ENGINE_UNAVAILABLE');

    const callNext = await doctor.post(`/api/queue/${state.departmentId}/call-next`, {});
    assert.equal(callNext.status, 503);
    assert.equal(callNext.body.error.code, 'ENGINE_UNAVAILABLE');

    const checkIn = await reception.post('/api/queue/check-in', { patientId: state.patients[0].id, departmentId: state.departmentId });
    assert.equal(checkIn.status, 503);
    assert.equal(checkIn.body.error.code, 'ENGINE_UNAVAILABLE');

    const priority = await doctor.patch(`/api/queue/entries/${state.e1.id}/priority`, { priorityLevel: 5, reason: 'Fictional attempt during recovery' });
    assert.equal(priority.status, 503);
    assert.equal(priority.body.error.code, 'ENGINE_UNAVAILABLE');

    const dsaStats = await doctor.get('/api/dsa/stats');
    assert.equal(dsaStats.status, 503);

    const health = await doctor.get('/api/health/engine');
    assert.ok([200, 503].includes(health.status));
    assert.ok(['recovering', 'starting'].includes(health.body.data.state), `health state was ${health.body.data.state}`);

    // The blocked operations must not have changed the database.
    const visits = await reception.get(`/api/patients/${state.patients[0].id}/visits`);
    assert.equal(visits.body.meta.total, 1, 'a blocked check-in must not create another visit');
  } finally {
    engineService.restartDelayMs = originalDelay;
  }
});

test('after automatic recovery the heaps are rebuilt from MySQL and the queue continues to work', async () => {
  const reception = await loggedInClient(app, ACCOUNTS.reception);
  const doctor = await loggedInClient(app, ACCOUNTS.doctor);
  const admin = await loggedInClient(app, ACCOUNTS.admin);

  await waitForEngineReady(12000);
  assert.equal(engineService.getStatus().state, 'ready');

  const stats = await admin.get('/api/dsa/stats');
  expectOk(stats);
  assert.equal(stats.body.data.inSync, true, 'every heap must be in sync after reconciliation');
  assert.equal(stats.body.data.heapValid, true);
  const recv = departmentStats(stats.body.data, state.departmentId);
  assert.equal(recv.engineSize, 2, 'both WAITING rows must be back in the heap');
  assert.equal(recv.dbWaiting, 2);

  const view = await reception.get(`/api/queue/${state.departmentId}`);
  expectOk(view);
  assert.deepEqual(view.body.data.waiting.map((e) => e.tokenId), [state.e1.tokenId, state.e2.tokenId], 'rebuilt heap keeps FIFO order');
  assert.equal(view.body.data.heap.valid, true);

  const tree = await doctor.get(`/api/dsa/departments/${state.departmentId}/tree`);
  expectOk(tree);
  assert.equal(tree.body.data.valid, true);
  assert.equal(tree.body.data.size, 2);
  const arrayIds = tree.body.data.array;
  assert.ok(Array.isArray(arrayIds) && arrayIds.length === 2);
  for (const id of arrayIds) {
    assert.equal(tree.body.data.indexMap[id], arrayIds.indexOf(id), 'index map must match array positions');
  }

  // Scheduling works again: call the FIFO head and complete it.
  const call = await doctor.post(`/api/queue/${state.departmentId}/call-next`, {});
  assert.equal(call.status, 200, JSON.stringify(call.body));
  assert.equal(call.body.data.entry.tokenId, state.e1.tokenId);
  const complete = await doctor.post(`/api/queue/entries/${state.e1.id}/complete`, { notes: 'Fictional note after recovery' });
  assert.equal(complete.status, 200);
});

test('controlled engine restart keeps active queue entries and leaves heaps consistent', async () => {
  const reception = await loggedInClient(app, ACCOUNTS.reception);
  const admin = await loggedInClient(app, ACCOUNTS.admin);

  await engineService.restart();
  await waitForEngineReady(12000);

  const stats = await admin.get('/api/dsa/stats');
  expectOk(stats);
  assert.equal(stats.body.data.inSync, true);
  assert.equal(stats.body.data.heapValid, true);
  const recv = departmentStats(stats.body.data, state.departmentId);
  assert.equal(recv.engineSize, 1);
  assert.equal(recv.dbWaiting, 1);

  const view = await reception.get(`/api/queue/${state.departmentId}`);
  expectOk(view);
  assert.deepEqual(view.body.data.waiting.map((e) => e.tokenId), [state.e2.tokenId], 'active entry survives a restart');
  assert.equal(view.body.data.heap.valid, true);
});
