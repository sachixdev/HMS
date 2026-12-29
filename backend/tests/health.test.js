// Integration tests for the Phase 1 health endpoints.
// The API test runner points DB_NAME at the isolated test database.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { closePool } from '../src/config/database.js';

const app = createApp();

after(async () => {
  await closePool();
});

test('GET /api returns the API description', async () => {
  const res = await request(app).get('/api');
  assert.equal(res.status, 200);
  assert.equal(res.body.success, true);
  assert.equal(res.body.data.name, 'MediQueue');
  assert.ok(res.body.data.notice.includes('Academic prototype'));
});

test('GET /api/health returns liveness without touching the database', async () => {
  const res = await request(app).get('/api/health');
  assert.equal(res.status, 200);
  assert.equal(res.body.success, true);
  assert.equal(res.body.data.status, 'ok');
  assert.equal(res.body.data.service, 'mediqueue-api');
  assert.equal(typeof res.body.data.uptimeSeconds, 'number');
});

test('GET /api/health/db reports a healthy, seeded database', async () => {
  const res = await request(app).get('/api/health/db');
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(res.body.success, true);
  const data = res.body.data;
  assert.equal(data.status, 'up');
  assert.equal(data.expectedTableCount, 17);
  assert.deepEqual(data.missingTables, []);
  assert.ok(data.tableCount >= 17);
  assert.ok(data.migrationsApplied.length >= 5);
  assert.ok(data.latencyMs >= 0);
  // Seed summary proves the demonstration data exists.
  assert.equal(data.seed.departments, 6);
  assert.equal(data.seed.doctors, 12);
  assert.equal(data.seed.patients, 30);
  assert.ok(data.seed.activeQueueEntries > 0);
});

test('Unknown API route returns a JSON 404 envelope', async () => {
  const res = await request(app).get('/api/does-not-exist');
  assert.equal(res.status, 404);
  assert.equal(res.body.success, false);
  assert.equal(res.body.error.code, 'ROUTE_NOT_FOUND');
});

test('Malformed JSON body returns INVALID_JSON', async () => {
  const res = await request(app)
    .post('/api/health')
    .set('Content-Type', 'application/json')
    .send('{"broken": ');
  assert.equal(res.status, 400);
  assert.equal(res.body.success, false);
  assert.equal(res.body.error.code, 'INVALID_JSON');
});

test('Security headers are present and x-powered-by is hidden', async () => {
  const res = await request(app).get('/api/health');
  assert.equal(res.headers['x-powered-by'], undefined);
  assert.ok(res.headers['content-security-policy']);
  assert.ok(res.headers['x-content-type-options']);
  assert.equal(res.headers['cache-control'], 'no-store');
  assert.equal(res.headers.etag, undefined);
  assert.equal(res.headers['set-cookie'], undefined);
});

test('static pages are not cached or tagged with validators', async () => {
  const res = await request(app).get('/index.html');
  assert.equal(res.status, 200);
  assert.equal(res.headers['cache-control'], 'no-store');
  assert.equal(res.headers.etag, undefined);
  assert.equal(res.headers['last-modified'], undefined);
});

test('GET /api/health/engine reports the engine state', async () => {
  const res = await request(app).get('/api/health/engine');
  assert.ok([200, 503].includes(res.status));
  assert.equal(res.body.success, true);
  assert.equal(typeof res.body.data.state, 'string');
  assert.equal(res.body.data.enginePath, undefined);
});
