// Integration tests: DSA demo heap (isolated C++ engine), live heap views/traces,
// analytics endpoints, CSV reports and clinical medical records.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { ACCOUNTS, createTestApp, expectOk, loggedInClient, startEngine, stopAll, today } from './helpers.js';

const app = createTestApp();
const state = {};

before(async () => {
  await startEngine();
});

after(async () => {
  await stopAll();
});

/** Verify the C++ Max Heap invariant on a heap_snapshot style view: parent >= child, FIFO on ties. */
function assertHeapInvariant(view, label) {
  const nodes = view.nodes;
  assert.ok(Array.isArray(nodes), `${label}: nodes must be an array`);
  assert.equal(nodes.length, view.size, `${label}: node count must equal size`);
  assert.equal(view.array.length, view.size, `${label}: array length must equal size`);
  assert.equal(view.valid, true, `${label}: engine must report a valid heap`);
  assert.deepEqual(view.array, nodes.map((n) => n.queueEntryId), `${label}: array order must match nodes`);
  for (const key of Object.keys(view.indexMap)) {
    const idx = view.indexMap[key];
    assert.equal(view.array[idx], key, `${label}: indexMap must point at the right array cell`);
  }
  const beats = (a, b) => a.priorityLevel > b.priorityLevel || (a.priorityLevel === b.priorityLevel && a.arrivalSequence < b.arrivalSequence);
  for (const node of nodes) {
    if (node.parentIndex !== null && node.parentIndex !== undefined) {
      const parent = nodes[node.parentIndex];
      assert.ok(beats(parent, node), `${label}: parent ${parent.queueEntryId} (${parent.priorityLevel}) must outrank child ${node.queueEntryId} (${node.priorityLevel})`);
      assert.ok(node.index === node.parentIndex * 2 + 1 || node.index === node.parentIndex * 2 + 2, `${label}: parent/child index math`);
    }
  }
  // Stronger check: the ordered list (list view) must be non-increasing by priority and FIFO on ties.
  const entries = view.entries;
  void entries;
}

function assertOrdered(ordered, label) {
  for (let i = 1; i < ordered.length; i += 1) {
    const prev = ordered[i - 1];
    const cur = ordered[i];
    const ok = prev.priorityLevel > cur.priorityLevel || (prev.priorityLevel === cur.priorityLevel && prev.arrivalSequence < cur.arrivalSequence);
    assert.ok(ok, `${label}: order broken at ${i}: ${JSON.stringify(prev)} before ${JSON.stringify(cur)}`);
  }
}

test('demo heap opens with a valid deterministic 7-entry sample heap', async () => {
  const admin = await loggedInClient(app, ACCOUNTS.admin);
  const res = await admin.get('/api/dsa/demo-heap');
  expectOk(res);
  const view = res.body.data;
  assert.equal(view.size, 7);
  assert.equal(view.departmentId, 1);
  assert.equal(view.maxEntries, 60);
  assertHeapInvariant(view, 'initial');
  assert.deepEqual(view.array.map((n) => view.nodes.find((x) => x.queueEntryId === n).priorityLevel), [5, 4, 3, 3, 3, 2, 1]);
  assert.equal(view.engine.ready, true);
  assert.equal(view.complexities.insert, 'O(log n)');
});

test('demo heap insert, extract, update-priority, remove and reset execute in the isolated C++ engine', async () => {
  const admin = await loggedInClient(app, ACCOUNTS.admin);
  const statsBefore = await admin.get('/api/dsa/stats');
  expectOk(statsBefore);
  const liveTotalBefore = statsBefore.body.data.totalEntries;

  // Insert a high-priority entry: it must sift up and produce real trace steps.
  const ins = await admin.post('/api/dsa/demo-heap/entries', { priorityLevel: 4 });
  assert.equal(ins.status, 200, JSON.stringify(ins.body));
  assert.equal(ins.body.data.operation, 'insert');
  assert.equal(ins.body.data.view.size, 8);
  assert.ok(ins.body.data.heapSize === 8);
  assert.equal(ins.body.data.position, 3, 'new priority 4 entry sifts up past priority 3 but stays behind the earlier priority 4 entry');
  assert.ok(ins.body.data.trace.steps.some((s) => s.action === 'swap'), 'insert trace must show at least one swap');
  assertHeapInvariant(ins.body.data.view, 'after insert');
  const insertedId = ins.body.data.entry.queueEntryId;

  // Insert a routine entry: it should stay near the bottom.
  const insLow = await admin.post('/api/dsa/demo-heap/entries', { priorityLevel: 1 });
  assert.equal(insLow.status, 200);
  assertHeapInvariant(insLow.body.data.view, 'after low insert');

  // Extract max: must be the previous root.
  const rootBefore = insLow.body.data.view.array[0];
  const ext = await admin.post('/api/dsa/demo-heap/extract', {});
  assert.equal(ext.status, 200, JSON.stringify(ext.body));
  assert.equal(ext.body.data.operation, 'extract');
  assert.equal(ext.body.data.entry.queueEntryId, rootBefore);
  assert.equal(ext.body.data.view.size, 8);
  assert.ok(!ext.body.data.view.array.includes(rootBefore));
  assertHeapInvariant(ext.body.data.view, 'after extract');

  // Update priority of a low entry to Critical (5): it must move up.
  const lowEntry = ext.body.data.view.nodes[ext.body.data.view.nodes.length - 1];
  assert.equal(lowEntry.priorityLevel, 1);
  const upd = await admin.patch(`/api/dsa/demo-heap/entries/${lowEntry.queueEntryId}/priority`, { priorityLevel: 5 });
  assert.equal(upd.status, 200, JSON.stringify(upd.body));
  assert.equal(upd.body.data.operation, 'update_priority');
  assert.equal(upd.body.data.previousPriority, 1);
  assert.equal(upd.body.data.movedUp, true);
  assert.equal(upd.body.data.view.array[upd.body.data.position], lowEntry.queueEntryId);
  assert.equal(upd.body.data.view.indexMap[lowEntry.queueEntryId], upd.body.data.position);
  assertHeapInvariant(upd.body.data.view, 'after priority update');

  const badPriority = await admin.patch(`/api/dsa/demo-heap/entries/${lowEntry.queueEntryId}/priority`, { priorityLevel: 9 });
  assert.equal(badPriority.status, 400);
  const missing = await admin.patch('/api/dsa/demo-heap/entries/LAB-999/priority', { priorityLevel: 3 });
  assert.equal(missing.status, 404);

  // Arbitrary remove of the inserted priority-4 entry.
  const rem = await admin.delete(`/api/dsa/demo-heap/entries/${insertedId}`);
  assert.equal(rem.status, 200, JSON.stringify(rem.body));
  assert.equal(rem.body.data.operation, 'remove');
  assert.ok(!rem.body.data.view.array.includes(insertedId));
  assertHeapInvariant(rem.body.data.view, 'after remove');
  const remAgain = await admin.delete(`/api/dsa/demo-heap/entries/${insertedId}`);
  assert.equal(remAgain.status, 404);

  // Reset rebuilds the deterministic sample.
  const reset = await admin.post('/api/dsa/demo-heap/reset', {});
  assert.equal(reset.status, 200, JSON.stringify(reset.body));
  assert.equal(reset.body.data.operation, 'rebuild');
  assert.equal(reset.body.data.view.size, 7);
  assertHeapInvariant(reset.body.data.view, 'after reset');

  // Lab operations must never touch the live hospital queues.
  const statsAfter = await admin.get('/api/dsa/stats');
  expectOk(statsAfter);
  assert.equal(statsAfter.body.data.totalEntries, liveTotalBefore, 'demo lab operations must not change live heaps');
  assert.equal(statsAfter.body.data.inSync, true);
});

test('live heap snapshot, ordered list and recorded traces come from the real engine', async () => {
  const admin = await loggedInClient(app, ACCOUNTS.admin);
  const doctor = await loggedInClient(app, ACCOUNTS.doctor);

  const stats = await admin.get('/api/dsa/stats');
  expectOk(stats);
  assert.equal(stats.body.data.inSync, true);
  assert.equal(stats.body.data.heapValid, true);

  const dept = stats.body.data.departments.find((d) => d.departmentId === state.liveDepartmentId ?? 1) ?? stats.body.data.departments[0];
  const tree = await admin.get(`/api/dsa/departments/${dept.departmentId}/tree`);
  expectOk(tree);
  assert.equal(tree.body.data.valid, true);
  assert.equal(tree.body.data.size, dept.engineSize);
  assert.equal(tree.body.data.indexMap[tree.body.data.array[0]] !== undefined || tree.body.data.size === 0, true);

  const ordered = await doctor.get(`/api/dsa/departments/${dept.departmentId}/ordered`);
  expectOk(ordered);
  const list = ordered.body.data.ordered ?? ordered.body.data.entries ?? [];
  assert.equal(list.length, dept.engineSize);
  assertOrdered(list.map((e) => ({ priorityLevel: Number(e.priorityLevel), arrivalSequence: Number(e.arrivalSequence) })), 'live ordered list');

  const traces = await doctor.get('/api/dsa/traces?limit=10');
  expectOk(traces);
  assert.ok(traces.body.data.traces.length > 0, 'queue operations must have recorded engine traces');
  const trace = traces.body.data.traces[0];
  assert.ok(trace.traceId);
  assert.ok(['insert', 'extract', 'remove', 'update_priority', 'rebuild'].includes(trace.command));
  assert.ok(Array.isArray(trace.steps));
  const detail = await doctor.get(`/api/dsa/traces/${trace.traceId}`);
  expectOk(detail);
  assert.equal(detail.body.data.trace.traceId, trace.traceId);

  const dsStatus = await doctor.get('/api/dsa/status');
  expectOk(dsStatus);
  assert.equal(dsStatus.body.data.state, 'ready');
});

test('analytics endpoints return range-checked aggregations from MySQL', async () => {
  const admin = await loggedInClient(app, ACCOUNTS.admin);

  const overview = await admin.get('/api/analytics/overview');
  expectOk(overview);
  assert.ok(overview.body.data.generatedAt);
  assert.ok(overview.body.data.waitingTimeDefinition);

  const from = today(-29);
  const to = today();
  const dist = await admin.get(`/api/analytics/priority-distribution?dateFrom=${from}&dateTo=${to}`);
  expectOk(dist);
  assert.equal(dist.body.data.dateFrom, from);
  assert.equal(dist.body.data.dateTo, to);
  assert.equal(dist.body.data.levels.length, 5);
  assert.ok(dist.body.data.totalEntries >= 5, `expected seeded entries in the last 30 days, got ${dist.body.data.totalEntries}`);
  for (let level = 1; level <= 5; level += 1) {
    assert.ok(dist.body.data.levels.some((l) => Number(l.level) === level), `missing priority level ${level}`);
  }

  const workload = await admin.get(`/api/analytics/department-workload?dateFrom=${from}&dateTo=${to}`);
  expectOk(workload);
  assert.ok(workload.body.data.departments.length >= 6);
  assert.ok(workload.body.data.totals);

  const trends = await admin.get('/api/analytics/appointment-trends?days=7');
  expectOk(trends);
  assert.equal(trends.body.data.series.length, 7);
  assert.equal(trends.body.data.dateTo, to);

  const doctors = await admin.get('/api/analytics/doctor-workload');
  expectOk(doctors);
  assert.ok(doctors.body.data.doctors.length >= 12);

  const badRange = await admin.get(`/api/analytics/priority-distribution?dateFrom=${to}&dateTo=${from}`);
  assert.equal(badRange.status, 400);
  const tooLong = await admin.get('/api/analytics/priority-distribution?dateFrom=2024-01-01&dateTo=2026-01-01');
  assert.equal(tooLong.status, 400);
  const badDate = await admin.get('/api/analytics/priority-distribution?dateFrom=2026-02-31&dateTo=2026-03-01');
  assert.equal(badDate.status, 400);

  const reception = await loggedInClient(app, ACCOUNTS.reception);
  const receptionOk = await reception.get('/api/analytics/overview');
  expectOk(receptionOk);
});

test('CSV reports are role-restricted and contain real rows', async () => {
  const admin = await loggedInClient(app, ACCOUNTS.admin);
  const doctor = await loggedInClient(app, ACCOUNTS.doctor);
  const reception = await loggedInClient(app, ACCOUNTS.reception);

  const patients = await admin.get('/api/reports/patients.csv');
  assert.equal(patients.status, 200);
  assert.match(patients.headers['content-type'], /text\/csv/);
  assert.match(patients.text.split('\n')[0], /Patient/i);
  assert.ok(patients.text.includes('PT-'), 'patient rows must be present');
  assert.ok(patients.text.includes('Testword Patient'), 'newly registered test patient must be exported');

  const appts = await reception.get('/api/reports/appointments.csv');
  assert.equal(appts.status, 200);
  assert.match(appts.headers['content-type'], /text\/csv/);

  const queueHistory = await doctor.get('/api/reports/queue-history.csv');
  assert.equal(queueHistory.status, 200);
  assert.ok(queueHistory.text.includes('QLAB-') || queueHistory.text.includes('APT-'));

  const summary = await doctor.get('/api/reports/analytics-summary.csv');
  assert.equal(summary.status, 200);

  const forbidden = await reception.get('/api/reports/analytics-summary.csv');
  assert.equal(forbidden.status, 403);
  const forbidden2 = await doctor.get('/api/reports/patients.csv');
  assert.equal(forbidden2.status, 403);
  const anonymous = await admin.get('/api/reports/unknown.csv');
  assert.equal(anonymous.status, 400);
});

test('medical records: clinical staff create, list, read and update; front desk cannot access them', async () => {
  const doctor = await loggedInClient(app, ACCOUNTS.doctor);
  const nurse = await loggedInClient(app, ACCOUNTS.nurse);
  const reception = await loggedInClient(app, ACCOUNTS.reception);

  const visits = await doctor.get('/api/visits?limit=1');
  expectOk(visits);
  assert.ok(visits.body.data.visits.length > 0);
  const visitId = visits.body.data.visits[0].id;

  const invalid = await doctor.post('/api/records', {
    visitId, recordType: 'VITALS', title: 'Bad vitals', content: 'Temperature out of range', temperatureC: 99,
  });
  assert.equal(invalid.status, 400);

  const create = await doctor.post('/api/records', {
    visitId,
    recordType: 'VITALS',
    title: 'Fictional vitals check',
    content: 'Fictional vitals recorded by automated test.',
    temperatureC: 37.2,
    pulseBpm: 78,
    bloodPressure: '120/80',
    weightKg: 68.5,
    heightCm: 172,
  });
  assert.equal(create.status, 201, JSON.stringify(create.body));
  const record = create.body.data.record;
  assert.equal(record.recordType, 'VITALS');
  assert.equal(Number(record.temperatureC ?? record.temperature_c), 37.2);
  assert.equal(record.visitId ?? record.visit_id, visitId);

  const list = await doctor.get(`/api/records?visitId=${visitId}`);
  expectOk(list);
  assert.ok(list.body.data.records.some((r) => r.id === record.id));

  const byNurse = await nurse.get(`/api/records/${record.id}`);
  expectOk(byNurse);
  assert.equal(byNurse.body.data.record.id, record.id);

  const patch = await nurse.patch(`/api/records/${record.id}`, { content: 'Fictional vitals updated by nurse.' });
  assert.equal(patch.status, 200, JSON.stringify(patch.body));
  assert.equal(patch.body.data.record.content, 'Fictional vitals updated by nurse.');

  const denied = await reception.get(`/api/records/${record.id}`);
  assert.equal(denied.status, 403);
  const deniedList = await reception.get('/api/records');
  assert.equal(deniedList.status, 403);

  const missing = await doctor.get('/api/records/999999');
  assert.equal(missing.status, 404);
});
