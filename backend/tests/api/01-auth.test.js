// Integration tests: login, logout, bearer access tokens, RBAC, and rate limits.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { ACCOUNTS, DEMO_PASSWORD, createTestApp, loggedInClient, newClient, stopAll } from './helpers.js';

const app = createTestApp();

after(async () => {
  await stopAll();
});

test('protected writes require a bearer token and never issue cookies', async () => {
  const res = await request(app).post('/api/patients').send({});
  assert.equal(res.status, 401);
  assert.equal(res.body.error.code, 'UNAUTHORIZED');
  assert.equal(res.headers['set-cookie'], undefined);

  const login = await request(app).post('/api/auth/login').send({ email: ACCOUNTS.admin, password: DEMO_PASSWORD });
  assert.equal(login.status, 200);
  assert.match(login.body.data.accessToken, /^[a-f0-9]{64}$/);
  assert.equal(login.headers['set-cookie'], undefined);
});

test('login rejects wrong password and unknown e-mail with the same generic error', async () => {
  const client = await newClient(app);
  const wrong = await client.login(ACCOUNTS.admin, 'WrongPassword1');
  assert.equal(wrong.status, 401);
  assert.equal(wrong.body.error.code, 'INVALID_CREDENTIALS');
  assert.equal(wrong.body.error.message, 'Invalid email or password.');

  const unknown = await client.login('nobody@mediqueue.test', DEMO_PASSWORD);
  assert.equal(unknown.status, 401);
  assert.equal(unknown.body.error.code, 'INVALID_CREDENTIALS');
  assert.equal(unknown.body.error.message, 'Invalid email or password.');
});

test('login validates the request body', async () => {
  const client = await newClient(app);
  const res = await client.post('/api/auth/login', { email: 'not-an-email', password: '' });
  assert.equal(res.status, 400);
  assert.equal(res.body.error.code, 'VALIDATION_ERROR');
  assert.ok(Array.isArray(res.body.error.details));
});

test('successful login returns a bearer token and current user', async () => {
  const client = await newClient(app);
  const res = await client.login(ACCOUNTS.admin);
  assert.equal(res.status, 200);
  assert.equal(res.body.success, true);
  assert.equal(res.body.data.user.email, ACCOUNTS.admin);
  assert.equal(res.body.data.user.role, 'ADMIN');
  assert.equal(res.body.data.user.passwordHash, undefined);
  assert.equal(res.body.data.user.password_hash, undefined);
  assert.match(client.token, /^[a-f0-9]{64}$/);
  assert.equal(res.headers['set-cookie'], undefined);

  const me = await client.get('/api/auth/me');
  assert.equal(me.status, 200);
  assert.equal(me.body.data.user.email, ACCOUNTS.admin);
  assert.equal(me.body.data.user.role, 'ADMIN');
  assert.equal(me.body.data.user.doctorId !== undefined, true);
});

test('all seeded roles can log in and receive their role', async () => {
  const expected = [
    [ACCOUNTS.admin, 'ADMIN'],
    [ACCOUNTS.reception, 'RECEPTIONIST'],
    [ACCOUNTS.doctor, 'DOCTOR'],
    [ACCOUNTS.nurse, 'NURSE'],
  ];
  for (const [email, role] of expected) {
    const client = await loggedInClient(app, email);
    const me = await client.get('/api/auth/me');
    assert.equal(me.status, 200, JSON.stringify(me.body));
    assert.equal(me.body.data.user.role, role);
    assert.equal(me.body.data.user.password_hash, undefined);
    await client.logout();
  }
});

test('me requires a bearer token; logout revokes it', async () => {
  const anonymous = await newClient(app);
  const unauth = await anonymous.get('/api/auth/me');
  assert.equal(unauth.status, 401);
  assert.equal(unauth.body.error.code, 'UNAUTHORIZED');

  const client = await loggedInClient(app, ACCOUNTS.reception);
  const before = await client.get('/api/auth/me');
  assert.equal(before.status, 200);
  const oldToken = client.token;

  const out = await client.logout();
  assert.equal(out.status, 204);
  assert.equal(out.headers['set-cookie'], undefined);
  assert.equal(client.token, null);

  const afterLogout = await request(app).get('/api/auth/me').set('Authorization', `Bearer ${oldToken}`);
  assert.equal(afterLogout.status, 401);
  assert.equal(afterLogout.body.error.code, 'UNAUTHORIZED');
});

test('an invalid bearer token cannot authenticate', async () => {
  const client = await loggedInClient(app, ACCOUNTS.nurse);
  await client.logout();
  const res = await client.get('/api/auth/me');
  assert.equal(res.status, 401);
});

test('login is rate limited per IP + e-mail', async () => {
  const client = await newClient(app);
  const email = 'ratelimited@mediqueue.test';
  let last = null;
  for (let i = 0; i < 10; i += 1) {
    last = await client.login(email, `WrongPass${i}1`);
    assert.equal(last.status, 401);
  }
  const blocked = await client.login(email, 'WrongPass11');
  assert.equal(blocked.status, 429);
  assert.equal(blocked.body.error.code, 'RATE_LIMITED');
});
