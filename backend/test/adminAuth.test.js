import './helpers/setup.js';
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import bcrypt from 'bcryptjs';
import { createApp } from '../src/app.js';
import { Admin } from '../src/models/Admin.js';
import { AuditLog } from '../src/models/AuditLog.js';
import { startDB, stopDB, clearDB } from './helpers/db.js';

const app = createApp();
before(startDB);
after(stopDB);
beforeEach(clearDB);

const PW = 'adminpass1';
async function makeAdmin(email, role = 'super_admin') {
  return Admin.create({ name: email.split('@')[0], email, role, passwordHash: await bcrypt.hash(PW, 10) });
}
async function login(email) {
  const agent = request.agent(app);
  const res = await agent.post('/api/admin/auth/login').send({ email, password: PW }).expect(200);
  return { agent, token: res.body.accessToken, body: res.body, res };
}

test('admin login sets httpOnly refresh cookie and returns permissions', async () => {
  await makeAdmin('root@x.com');
  const { body, res } = await login('root@x.com');
  assert.equal(body.admin.role, 'super_admin');
  assert.ok(body.admin.permissions.includes('admins:manage'));
  assert.equal(body.refreshToken, undefined);
  const cookie = res.headers['set-cookie'].join(';');
  assert.match(cookie, /admin_rt=/);
  assert.match(cookie, /HttpOnly/);
  assert.match(cookie, /Path=\/api\/admin\/auth/);
});

test('admin refresh via cookie requires client header and rotates', async () => {
  await makeAdmin('root@x.com');
  const { agent } = await login('root@x.com');
  await agent.post('/api/admin/auth/refresh').expect(403);
  const r = await agent.post('/api/admin/auth/refresh').set('X-Requested-With', 'admin-app').expect(200);
  assert.ok(r.body.accessToken);
  await agent.get('/api/admin/auth/me').set('Authorization', `Bearer ${r.body.accessToken}`).expect(200);
});

test('logout revokes the session immediately, even for an unexpired access token', async () => {
  await makeAdmin('root@x.com');
  const { agent, token } = await login('root@x.com');
  await agent.post('/api/admin/auth/logout').expect(204);
  await request(app).get('/api/admin/auth/me').set('Authorization', `Bearer ${token}`).expect(401);
});

test('account locks after repeated failures and audit logs are written', async () => {
  await makeAdmin('root@x.com');
  for (let i = 0; i < 3; i++) {
    await request(app).post('/api/admin/auth/login').send({ email: 'root@x.com', password: 'wrong1234' }).expect(401);
  }
  const locked = await request(app).post('/api/admin/auth/login').send({ email: 'root@x.com', password: PW }).expect(423);
  assert.equal(locked.body.error.code, 'ACCOUNT_LOCKED');
  assert.equal(await AuditLog.countDocuments({ action: 'admin.login', success: false }), 4);
});

test('RBAC: viewer cannot manage admins; super admin can', async () => {
  await makeAdmin('root@x.com');
  await makeAdmin('view@x.com', 'viewer');
  const viewer = await login('view@x.com');
  await request(app).get('/api/admin/admins').set('Authorization', `Bearer ${viewer.token}`).expect(403);
  await request(app).get('/api/admin/overview').set('Authorization', `Bearer ${viewer.token}`).expect(200);

  const root = await login('root@x.com');
  const auth = { Authorization: `Bearer ${root.token}` };
  const created = await request(app).post('/api/admin/admins').set(auth)
    .send({ name: 'Mia', email: 'mia@x.com', password: 'manager123', role: 'music_manager' }).expect(201);
  assert.equal(created.body.admin.role, 'music_manager');
  const list = await request(app).get('/api/admin/admins').set(auth).expect(200);
  assert.equal(list.body.items.length, 3);
});

test('role change revokes target sessions; last super admin is protected', async () => {
  const root = await makeAdmin('root@x.com');
  const mgr = await makeAdmin('mgr@x.com', 'music_manager');
  const rootS = await login('root@x.com');
  const mgrS = await login('mgr@x.com');
  const auth = { Authorization: `Bearer ${rootS.token}` };

  await request(app).patch(`/api/admin/admins/${mgr._id}`).set(auth).send({ role: 'viewer' }).expect(200);
  await request(app).get('/api/admin/auth/me').set('Authorization', `Bearer ${mgrS.token}`).expect(401);

  await request(app).patch(`/api/admin/admins/${root._id}`).set(auth).send({ status: 'disabled' }).expect(400);
  await request(app).patch(`/api/admin/admins/${root._id}`).set(auth).send({ role: 'viewer' }).expect(400);
  await request(app).patch('/api/admin/admins/not-an-id').set(auth).send({ role: 'viewer' }).expect(400);
});

test('overview returns real counts', async () => {
  await makeAdmin('root@x.com');
  await request(app).post('/api/auth/register').send({ name: 'U', email: 'u@x.com', password: 'secret123' }).expect(201);
  const { token } = await login('root@x.com');
  const res = await request(app).get('/api/admin/overview').set('Authorization', `Bearer ${token}`).expect(200);
  assert.equal(res.body.users.total, 1);
  assert.equal(res.body.admins.total, 1);
  assert.equal(res.body.admins.byRole.super_admin, 1);
});

test('audit log listing paginates by cursor', async () => {
  await makeAdmin('root@x.com');
  const { token } = await login('root@x.com');
  await login('root@x.com');
  await login('root@x.com');
  const auth = { Authorization: `Bearer ${token}` };
  const p1 = await request(app).get('/api/admin/audit-logs?limit=2').set(auth).expect(200);
  assert.equal(p1.body.items.length, 2);
  assert.ok(p1.body.nextCursor);
  const p2 = await request(app).get(`/api/admin/audit-logs?limit=2&cursor=${p1.body.nextCursor}`).set(auth).expect(200);
  assert.equal(p2.body.items.length, 1);
  assert.equal(p2.body.nextCursor, null);
});
