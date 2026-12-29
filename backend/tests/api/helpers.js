// Shared helpers for Phase 3 API integration tests.
// The runner (tests/run-api-tests.js) points DB_NAME at a separate test database
// and every test file starts its own isolated C++ engine child process.
import request from 'supertest';
import { createApp } from '../../src/app.js';
import { closePool } from '../../src/config/database.js';
import { engineService } from '../../src/services/engine.service.js';
import { shutdownDemoEngine } from '../../src/services/demo-heap.service.js';
import * as queueService from '../../src/services/queue.service.js';

export const DEMO_PASSWORD = 'MediQueue@123';

export const ACCOUNTS = Object.freeze({
  admin: 'admin@mediqueue.test',
  reception: 'reception1@mediqueue.test',
  reception2: 'reception2@mediqueue.test',
  doctor: 'arjun.mehta@mediqueue.test', // Cardiology (doctor id 1)
  doctor2: 'divya.raghavan@mediqueue.test', // Cardiology (doctor id 2)
  doctorGen: 'rohan.iyer@mediqueue.test', // General Medicine
  nurse: 'nurse1@mediqueue.test',
  nurse2: 'nurse2@mediqueue.test',
});

export function createTestApp() {
  return createApp();
}

/** Start the persistent C++ engine with the real reconciler (rebuilds heaps from the test DB). */
export async function startEngine() {
  engineService.setReconciler(queueService.reconcileAll);
  await engineService.start();
  return engineService;
}

/** Wait until the engine is ready again (after a simulated crash). */
export function waitForEngineReady(timeoutMs = 8000) {
  return engineService.waitUntilReady(timeoutMs);
}

/** Stop the live engine, the isolated demo-heap engine, and MySQL pool. */
export async function stopAll() {
  try {
    await shutdownDemoEngine();
  } catch {
    /* ignore */
  }
  try {
    await engineService.shutdown();
  } catch {
    /* ignore */
  }
  await closePool();
}

/**
* A test client that attaches its bearer token to authenticated API requests.
 */
export async function newClient(app) {
  const agent = request.agent(app);
 let accessToken = null;
 const withToken = (req, pathname) => {
   if (accessToken && pathname !== '/api/auth/login') req.set('Authorization', `Bearer ${accessToken}`);
   return req;
 };

  const client = {
    agent,
    get token() {
     return accessToken;
    },
    setToken(token) {
     accessToken = token;
    },
    get(pathname) {
     return withToken(agent.get(pathname), pathname);
    },
    post(pathname, body = {}) {
     return withToken(agent.post(pathname), pathname).send(body);
    },
    patch(pathname, body = {}) {
     return withToken(agent.patch(pathname), pathname).send(body);
    },
    put(pathname, body = {}) {
     return withToken(agent.put(pathname), pathname).send(body);
    },
    delete(pathname) {
     return withToken(agent.delete(pathname), pathname);
    },
   async login(email, password = DEMO_PASSWORD) {
     const loginRes = await withToken(agent.post('/api/auth/login'), '/api/auth/login').send({ email, password });
     if (loginRes.status === 200) accessToken = loginRes.body.data.accessToken;
      return loginRes;
    },
   async logout() {
     const res = await client.post('/api/auth/logout');
     if (res.status === 204) accessToken = null;
     return res;
    },
  };
  return client;
}

/** Create a client already logged in as the given account. */
export async function loggedInClient(app, email, password = DEMO_PASSWORD) {
  const client = await newClient(app);
  const res = await client.login(email, password);
  if (res.status !== 200) throw new Error(`Login failed for ${email}: ${res.status} ${JSON.stringify(res.body)}`);
  return client;
}

// ------------------------------------------------------------------ dates
const pad = (n, w = 2) => String(n).padStart(w, '0');
export function ymd(d) {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
export function today(offsetDays = 0) {
  const d = new Date();
  d.setDate(d.getDate() + offsetDays);
  return ymd(d);
}
export function isoDow(dateStr) {
  const day = new Date(`${dateStr}T00:00:00Z`).getUTCDay();
  return day === 0 ? 7 : day;
}
/** Next date (strictly after today) that falls on ISO weekday `dow` (1=Mon..7=Sun). */
export function nextDateForDow(dow, minOffset = 1) {
  const d = new Date();
  d.setDate(d.getDate() + minOffset);
  while (isoDow(ymd(d)) !== dow) d.setDate(d.getDate() + 1);
  return ymd(d);
}
/** Next weekday (Mon-Fri, doctors' seeded schedule days). */
export function nextWeekdayDate(minOffset = 1) {
  const d = new Date();
  d.setDate(d.getDate() + minOffset);
  while (![1, 2, 3, 4, 5].includes(isoDow(ymd(d)))) d.setDate(d.getDate() + 1);
  return ymd(d);
}

/** Unwrap the success envelope or throw with the full body for clear failures. */
export function expectOk(res, status = 200) {
  if (res.status !== status) {
    throw new Error(`Expected HTTP ${status} but got ${res.status}: ${JSON.stringify(res.body)}`);
  }
  if (res.body?.success !== true) throw new Error(`Expected success envelope: ${JSON.stringify(res.body)}`);
  return res.body;
}
