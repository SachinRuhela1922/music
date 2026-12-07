import './helpers/setup.js';
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { startDB, stopDB, clearDB } from './helpers/db.js';

const app = createApp();
before(startDB);
after(stopDB);
beforeEach(clearDB);

const creds = { name: 'Asha', email: 'Asha@Example.com', password: 'secret123' };

test('register returns tokens and normalises email; duplicate is rejected', async () => {
  const res = await request(app).post('/api/auth/register').send(creds).expect(201);
  assert.equal(res.body.user.email, 'asha@example.com');
  assert.ok(res.body.accessToken && res.body.refreshToken);
  assert.equal(res.body.user.passwordHash, undefined);
  const dup = await request(app).post('/api/auth/register').send(creds).expect(409);
  assert.equal(dup.body.error.code, 'EMAIL_TAKEN');
});

test('register validates input', async () => {
  const res = await request(app).post('/api/auth/register').send({ name: '', email: 'bad', password: 'short' }).expect(400);
  assert.equal(res.body.error.code, 'VALIDATION_ERROR');
  assert.ok(res.body.error.details.length >= 3);
});

test('login, me, wrong password', async () => {
  await request(app).post('/api/auth/register').send(creds).expect(201);
  await request(app).post('/api/auth/login').send({ email: creds.email, password: 'wrongpass1' }).expect(401);
  const login = await request(app).post('/api/auth/login').send({ email: creds.email, password: creds.password }).expect(200);
  const me = await request(app).get('/api/auth/me').set('Authorization', `Bearer ${login.body.accessToken}`).expect(200);
  assert.equal(me.body.user.name, 'Asha');
  await request(app).get('/api/auth/me').expect(401);
  await request(app).get('/api/auth/me').set('Authorization', 'Bearer garbage').expect(401);
});

test('user token is rejected by admin API', async () => {
  const reg = await request(app).post('/api/auth/register').send(creds).expect(201);
  await request(app).get('/api/admin/auth/me').set('Authorization', `Bearer ${reg.body.accessToken}`).expect(401);
});

test('refresh rotates the token and detects reuse', async () => {
  const reg = await request(app).post('/api/auth/register').send(creds).expect(201);
  const first = reg.body.refreshToken;
  const r1 = await request(app).post('/api/auth/refresh').send({ refreshToken: first }).expect(200);
  assert.notEqual(r1.body.refreshToken, first);
  // Reusing the old token revokes the session, so the new one stops working too.
  await request(app).post('/api/auth/refresh').send({ refreshToken: first }).expect(401);
  await request(app).post('/api/auth/refresh').send({ refreshToken: r1.body.refreshToken }).expect(401);
});

test('logout revokes the refresh token', async () => {
  const reg = await request(app).post('/api/auth/register').send(creds).expect(201);
  await request(app).post('/api/auth/logout').send({ refreshToken: reg.body.refreshToken }).expect(204);
  await request(app).post('/api/auth/refresh').send({ refreshToken: reg.body.refreshToken }).expect(401);
});

test('update profile and change password', async () => {
  const reg = await request(app).post('/api/auth/register').send(creds).expect(201);
  const auth = { Authorization: `Bearer ${reg.body.accessToken}` };
  const upd = await request(app).patch('/api/auth/me').set(auth).send({ name: 'Asha K', preferences: { playbackQuality: 'high' } }).expect(200);
  assert.equal(upd.body.user.name, 'Asha K');
  assert.equal(upd.body.user.preferences.playbackQuality, 'high');
  await request(app).patch('/api/auth/me').set(auth).send({ email: 'x@y.com' }).expect(400);
  await request(app).post('/api/auth/change-password').set(auth).send({ currentPassword: 'nope', newPassword: 'newpass123' }).expect(400);
  await request(app).post('/api/auth/change-password').set(auth).send({ currentPassword: creds.password, newPassword: 'newpass123' }).expect(204);
  await request(app).post('/api/auth/login').send({ email: creds.email, password: 'newpass123' }).expect(200);
});
