// Integration tests: authentication gates, role-based access control and public data sanitisation.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { ACCOUNTS, createTestApp, loggedInClient, newClient, startEngine, stopAll } from './helpers.js';

const app = createTestApp();

before(async () => {
  await startEngine();
});

after(async () => {
  await stopAll();
});

const FORBIDDEN_PUBLIC_KEYS = new Set([
  'patientId', 'patientName', 'patientCode', 'fullName', 'phone', 'email', 'address',
  'dateOfBirth', 'dob', 'gender', 'bloodGroup', 'visitId', 'visitCode', 'appointmentId',
  'chiefComplaint', 'priorityReason', 'emergencyContactName', 'emergencyContactPhone',
]);

function collectKeys(value, keys = []) {
  if (Array.isArray(value)) {
    for (const item of value) collectKeys(item, keys);
  } else if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) {
      keys.push(k);
      collectKeys(v, keys);
    }
  }
  return keys;
}

test('anonymous requests are rejected on every protected module', async () => {
  const client = await newClient(app);
  const protectedGets = [
    '/api/auth/me', '/api/patients', '/api/departments', '/api/doctors', '/api/appointments',
    '/api/visits', '/api/queue/1', '/api/dsa/stats', '/api/dsa/demo-heap', '/api/records',
    '/api/analytics/overview', '/api/users', '/api/audit-logs', '/api/reports/patients.csv',
  ];
  for (const path of protectedGets) {
    const res = await client.get(path);
    assert.equal(res.status, 401, `${path} must require a session, got ${res.status}`);
    assert.equal(res.body.error.code, 'UNAUTHORIZED', path);
  }
  // State-changing requests require a valid bearer token.
  const post = await client.post('/api/patients', {});
  assert.ok([401, 403].includes(post.status), `unexpected status ${post.status}`);
});

test('receptionist can run front-desk work but is blocked from clinical, DSA, admin and report actions', async () => {
  const client = await loggedInClient(app, ACCOUNTS.reception);

  // Allowed
  assert.equal((await client.get('/api/patients')).status, 200);
  assert.equal((await client.get('/api/departments')).status, 200);
  assert.equal((await client.get('/api/doctors?limit=5')).status, 200);
  assert.equal((await client.get('/api/appointments?limit=5')).status, 200);
  assert.equal((await client.get('/api/queue/1')).status, 200);
  assert.equal((await client.get('/api/analytics/overview')).status, 200);
  assert.equal((await client.get('/api/reports/patients.csv')).status, 200);

  // Forbidden
  const forbidden = [
    ['post', '/api/users', { fullName: 'Nope Person', email: 'nope@mediqueue.test', password: 'Passw0rd1', role: 'NURSE' }],
    ['post', '/api/departments', { code: 'NOPE', name: 'Nope' }],
    ['post', '/api/doctors', {}],
    ['get', '/api/users'],
    ['get', '/api/audit-logs'],
    ['get', '/api/records'],
    ['get', '/api/dsa/demo-heap'],
    ['get', '/api/dsa/stats'],
    ['post', '/api/queue/1/call-next', {}],
    ['patch', '/api/queue/entries/1/priority', { priorityLevel: 5, reason: 'Trying to escalate' }],
    ['post', '/api/queue/entries/1/complete', {}],
    ['get', '/api/reports/analytics-summary.csv'],
  ];
  for (const [method, path, body] of forbidden) {
    const res = body === undefined ? await client[method](path) : await client[method](path, body);
    assert.equal(res.status, 403, `${method.toUpperCase()} ${path} should be 403, got ${res.status} ${JSON.stringify(res.body)}`);
    assert.equal(res.body.error.code, 'FORBIDDEN', `${method.toUpperCase()} ${path}`);
  }
});

test('doctor is limited to clinical work and own profile; admin-only modules are blocked', async () => {
  const client = await loggedInClient(app, ACCOUNTS.doctor);

  // Allowed
  assert.equal((await client.get('/api/records?limit=5')).status, 200);
  assert.equal((await client.get('/api/dsa/stats')).status, 200);
  assert.equal((await client.get('/api/dsa/demo-heap')).status, 200);
  assert.equal((await client.get('/api/analytics/overview')).status, 200);
  assert.equal((await client.get('/api/reports/queue-history.csv')).status, 200);
  assert.equal((await client.get('/api/queue/1')).status, 200);

  // Own profile update is allowed (set availability to its current value to stay idempotent).
  const me = await client.get('/api/auth/me');
  assert.equal(me.status, 200);
  const ownDoctorId = me.body.data.user.doctorId;
  assert.ok(ownDoctorId, 'doctor session must carry a doctorId');
  const own = await client.get(`/api/doctors/${ownDoctorId}`);
  assert.equal(own.status, 200);
  const ownPatch = await client.patch(`/api/doctors/${ownDoctorId}`, { isAvailable: own.body.data.doctor.isAvailable });
  assert.equal(ownPatch.status, 200, JSON.stringify(ownPatch.body));

  // Another doctor's profile is forbidden.
  const otherDoctorId = ownDoctorId === 1 ? 2 : 1;
  const otherPatch = await client.patch(`/api/doctors/${otherDoctorId}`, { isAvailable: true });
  assert.equal(otherPatch.status, 403);
  assert.equal(otherPatch.body.error.code, 'FORBIDDEN');

  // Admin / front-desk actions are forbidden.
  const forbidden = [
    ['get', '/api/users'],
    ['get', '/api/audit-logs'],
    ['post', '/api/patients', { fullName: 'Doctor Patient', dateOfBirth: '1990-01-01', gender: 'OTHER', phone: '9000000001' }],
    ['post', '/api/appointments', {}],
    ['post', '/api/visits', {}],
    ['post', '/api/departments', { code: 'NOPE', name: 'Nope' }],
    ['post', '/api/doctors', {}],
    ['get', '/api/reports/patients.csv'],
  ];
  for (const [method, path, body] of forbidden) {
    const res = body === undefined ? await client[method](path) : await client[method](path, body);
    assert.equal(res.status, 403, `${method.toUpperCase()} ${path} should be 403, got ${res.status}`);
  }
});

test('nurse can view clinical data and the heap lab but cannot book, register staff or manage departments', async () => {
  const client = await loggedInClient(app, ACCOUNTS.nurse);

  assert.equal((await client.get('/api/records?limit=5')).status, 200);
  assert.equal((await client.get('/api/dsa/demo-heap')).status, 200);
  assert.equal((await client.get('/api/queue/1')).status, 200);

  const forbidden = [
    ['post', '/api/appointments', {}],
    ['post', '/api/visits', {}],
    ['post', '/api/patients', { fullName: 'Nurse Patient', dateOfBirth: '1990-01-01', gender: 'OTHER', phone: '9000000002' }],
    ['post', '/api/doctors', {}],
    ['post', '/api/departments', { code: 'NOPE', name: 'Nope' }],
    ['get', '/api/users'],
    ['get', '/api/analytics/overview'],
    ['get', '/api/reports/patients.csv'],
  ];
  for (const [method, path, body] of forbidden) {
    const res = body === undefined ? await client[method](path) : await client[method](path, body);
    assert.equal(res.status, 403, `${method.toUpperCase()} ${path} should be 403, got ${res.status}`);
  }

  // Nurse passes the clinical role gate and reaches body validation for priority changes.
  const invalidPriority = await client.patch('/api/queue/entries/1/priority', { priorityLevel: 9, reason: 'x' });
  assert.equal(invalidPriority.status, 400);
  assert.equal(invalidPriority.body.error.code, 'VALIDATION_ERROR');
});

test('admin manages staff and audit logs but is blocked from clinical actions', async () => {
  const client = await loggedInClient(app, ACCOUNTS.admin);
  assert.equal((await client.get('/api/users?limit=5')).status, 200);
  assert.equal((await client.get('/api/audit-logs?limit=5')).status, 200);

  const callNext = await client.post('/api/queue/1/call-next', {});
  assert.equal(callNext.status, 403);
  assert.equal(callNext.body.error.code, 'FORBIDDEN');

  const records = await client.get('/api/records');
  assert.equal(records.status, 403);

  const priority = await client.patch('/api/queue/entries/1/priority', { priorityLevel: 5, reason: 'Admin trying to escalate' });
  assert.equal(priority.status, 403);
});

test('public display endpoints need no session and never expose private patient or staff data', async () => {
  const client = await newClient(app);
  const display = await client.get('/api/public/display');
  assert.equal(display.status, 200);
  assert.ok(Array.isArray(display.body.data.departments) && display.body.data.departments.length > 0);
  const keys = collectKeys(display.body.data);
  const leaked = keys.filter((k) => FORBIDDEN_PUBLIC_KEYS.has(k));
  assert.deepEqual(leaked, [], `public display payload leaked keys: ${leaked.join(', ')}`);

  const one = await client.get('/api/public/departments/CARD');
  assert.equal(one.status, 200);
  assert.equal(one.body.data.department.code, 'CARD');
  const leakedOne = collectKeys(one.body.data).filter((k) => FORBIDDEN_PUBLIC_KEYS.has(k));
  assert.deepEqual(leakedOne, []);

  const missing = await client.get('/api/public/departments/ZZZZ');
  assert.equal(missing.status, 404);
});
