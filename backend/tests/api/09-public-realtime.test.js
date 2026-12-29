// Integration tests: public token display API and real Socket.IO delivery.
// Starts a real HTTP server with Socket.IO attached, connects a real socket.io-client
// as an anonymous public display and as an authenticated staff member, and checks
// that events arrive with sanitised payloads for the public room.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { io as ioClient } from 'socket.io-client';
import {
  ACCOUNTS, DEMO_PASSWORD, createTestApp, expectOk, loggedInClient, startEngine, stopAll,
} from './helpers.js';
import { initRealtime, closeRealtime } from '../../src/realtime/socket.js';

const app = createTestApp();
const state = { sockets: [], server: null, port: null };
let phoneSeq = 0;
const nextPhone = () => `5${String(300000000 + (Date.now() % 100000) * 10 + (phoneSeq += 1)).slice(0, 9)}`;

before(async () => {
  await startEngine();
  state.server = http.createServer(app);
  initRealtime(state.server);
  await new Promise((resolve) => state.server.listen(0, '127.0.0.1', resolve));
  state.port = state.server.address().port;
});

after(async () => {
  for (const s of state.sockets) {
    try {
      s.disconnect();
    } catch {
      /* ignore */
    }
  }
  await closeRealtime();
  await new Promise((resolve) => state.server.close(resolve));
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

function waitForEvent(socket, event, predicate = () => true, timeoutMs = 6000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.off(event, handler);
      reject(new Error(`Timed out waiting for socket event "${event}"`));
    }, timeoutMs);
    function handler(payload) {
      try {
        if (!predicate(payload)) return;
      } catch {
        return;
      }
      clearTimeout(timer);
      socket.off(event, handler);
      resolve(payload);
    }
    socket.on(event, handler);
  });
}

function connectSocket(options) {
  const socket = ioClient(`http://127.0.0.1:${state.port}`, {
    transports: ['websocket'],
    reconnection: false,
    forceNew: true,
    ...options,
  });
  state.sockets.push(socket);
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Socket connection timed out')), 5000);
    socket.once('connect', () => {
      clearTimeout(timer);
      resolve(socket);
    });
    socket.once('connect_error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
  });
}

test('public display API returns sanitised token data for active departments only', async () => {
  const reception = await loggedInClient(app, ACCOUNTS.reception);
  const res = await reception.get('/api/public/display');
  expectOk(res);
  const display = res.body.data;
  assert.ok(display.generatedAt);
  assert.ok(display.departments.length >= 6);
  for (const dept of display.departments) {
    assert.ok(dept.departmentId && dept.code && dept.name);
    assert.ok(Array.isArray(dept.nowServing));
    assert.ok(Array.isArray(dept.waiting));
    assert.equal(dept.waitingCount, dept.waiting.length);
    for (const item of dept.waiting) {
      assert.deepEqual(Object.keys(item).sort(), ['priorityColor', 'priorityLevel', 'priorityName', 'tokenLabel', 'tokenNumber']);
    }
    for (const item of dept.nowServing) {
      assert.deepEqual(Object.keys(item).sort(), ['room', 'status', 'tokenLabel', 'tokenNumber']);
    }
  }
  assert.deepEqual(collectKeys(display).filter((k) => FORBIDDEN_PUBLIC_KEYS.has(k)), []);

  // The CARD department has seeded fictional waiting tokens.
  const card = display.departments.find((d) => d.code === 'CARD');
  assert.ok(card, 'CARD department must be listed');
  assert.ok(card.waiting.length > 0, 'seeded Cardiology queue must show waiting tokens');
  assert.match(card.waiting[0].tokenLabel, /^CARD-\d{3}$/);

  const one = await reception.get('/api/public/departments/CARD');
  expectOk(one);
  assert.equal(one.body.data.department.code, 'CARD');
  assert.deepEqual(collectKeys(one.body.data).filter((k) => FORBIDDEN_PUBLIC_KEYS.has(k)), []);

  const missing = await reception.get('/api/public/departments/NOPE');
  assert.equal(missing.status, 404);
  assert.equal(missing.body.error.code, 'NOT_FOUND');
});

test('the Socket.IO browser client is served locally and an anonymous socket receives sanitised public events', async () => {
  // Socket.IO serves its browser client from the real HTTP server it is attached to.
  const asset = await fetch(`http://127.0.0.1:${state.port}/socket.io/socket.io.js`);
  assert.equal(asset.status, 200);
  assert.match(asset.headers.get('content-type') ?? '', /javascript/);

  const admin = await loggedInClient(app, ACCOUNTS.admin);
  const reception = await loggedInClient(app, ACCOUNTS.reception);
  const doctor = await loggedInClient(app, ACCOUNTS.doctor);

  const dept = await admin.post('/api/departments', { code: 'PUBL', name: 'Public Display Clinic', location: 'Test Lobby' });
  assert.equal(dept.status, 201, JSON.stringify(dept.body));
  const departmentId = dept.body.data.department.id;

  const patient = await reception.post('/api/patients', {
    fullName: 'Public Socket Patient', dateOfBirth: '1994-09-09', gender: 'OTHER', phone: nextPhone(),
  });
  assert.equal(patient.status, 201, JSON.stringify(patient.body));

  const publicSocket = await connectSocket({});
  assert.equal(publicSocket.connected, true);

  // Check-in: public room receives a queue:updated payload with token data only.
  const updatedPromise = waitForEvent(publicSocket, 'queue:updated', (p) => p && p.departmentId === departmentId);
  const checkIn = await reception.post('/api/queue/check-in', {
    patientId: patient.body.data.patient.id, departmentId, chiefComplaint: 'Fictional public test',
  });
  assert.equal(checkIn.status, 201, JSON.stringify(checkIn.body));
  const updated = await updatedPromise;
  assert.equal(updated.code, 'PUBL');
  assert.equal(updated.waitingCount, 1);
  assert.equal(updated.waiting[0].tokenLabel, 'PUBL-001');
  assert.deepEqual(collectKeys(updated).filter((k) => FORBIDDEN_PUBLIC_KEYS.has(k)), [], 'public queue:updated must be sanitised');

  // Call-next: public room receives a sanitised queue:called payload.
  const calledPromise = waitForEvent(publicSocket, 'queue:called', (p) => p && p.departmentId === departmentId);
  const call = await doctor.post(`/api/queue/${departmentId}/call-next`, {});
  assert.equal(call.status, 200, JSON.stringify(call.body));
  const called = await calledPromise;
  assert.equal(called.tokenNumber, 1);
  assert.equal(called.tokenLabel, 'PUBL-001');
  assert.equal(called.status, 'CALLED');
  assert.equal(called.patientName, undefined);
  assert.equal(called.entry, undefined, 'staff entry details must not go to the public room');
  assert.deepEqual(collectKeys(called).filter((k) => FORBIDDEN_PUBLIC_KEYS.has(k)), [], 'public queue:called must be sanitised');

  // Completion also reaches the public room.
  const completedPromise = waitForEvent(publicSocket, 'queue:entry-completed', (p) => p && p.departmentId === departmentId);
  const complete = await doctor.post(`/api/queue/entries/${call.body.data.entry.id}/complete`, {});
  assert.equal(complete.status, 200, JSON.stringify(complete.body));
  const completed = await completedPromise;
  assert.equal(completed.status, 'COMPLETED');
  assert.deepEqual(collectKeys(completed).filter((k) => FORBIDDEN_PUBLIC_KEYS.has(k)), []);
  state.departmentId = departmentId;
});

test('an authenticated staff socket receives staff payloads (with patient display data) for its department', async () => {
  const base = `http://127.0.0.1:${state.port}`;

  // Real HTTP login so the WebSocket handshake uses the same bearer token as REST.
  const loginRes = await fetch(`${base}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: ACCOUNTS.doctor, password: DEMO_PASSWORD }),
  });
  assert.equal(loginRes.status, 200);
  const { accessToken } = (await loginRes.json()).data;

  // Anonymous socket must NOT receive staff payloads; it only joins the public room.
  const staffSocket = await connectSocket({ auth: { accessToken } });
  const departmentId = state.departmentId;

  const admin = await loggedInClient(app, ACCOUNTS.admin);
  const reception = await loggedInClient(app, ACCOUNTS.reception);
  const doctor = await loggedInClient(app, ACCOUNTS.doctor);
  const patient = await reception.post('/api/patients', {
    fullName: 'Staff Socket Patient', dateOfBirth: '1970-05-05', gender: 'MALE', phone: nextPhone(),
  });
  assert.equal(patient.status, 201, JSON.stringify(patient.body));

  const staffUpdate = waitForEvent(staffSocket, 'queue:updated', (p) => p && p.departmentId === departmentId);
  const checkIn = await reception.post('/api/queue/check-in', { patientId: patient.body.data.patient.id, departmentId });
  assert.equal(checkIn.status, 201, JSON.stringify(checkIn.body));
  const payload = await staffUpdate;
  assert.equal(payload.departmentId, departmentId);
  assert.ok(Array.isArray(payload.waiting) && payload.waiting.length === 1);
  assert.equal(payload.waiting[0].patientName, 'Staff Socket Patient', 'staff payloads include patient display data');
  assert.equal(typeof payload.heapSize, 'number');

  const staffCalled = waitForEvent(staffSocket, 'queue:called', (p) => p && p.departmentId === departmentId);
  const call = await doctor.post(`/api/queue/${departmentId}/call-next`, {});
  assert.equal(call.status, 200, JSON.stringify(call.body));
  const calledPayload = await staffCalled;
  assert.equal(calledPayload.tokenId, call.body.data.entry.tokenId);
  assert.equal(calledPayload.entry.status, 'CALLED');

  // Unknown department in the API is a clean 404.
  const bad = await admin.get('/api/public/departments/ZZZZ');
  assert.equal(bad.status, 404);
});
