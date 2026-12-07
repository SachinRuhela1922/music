import bcrypt from 'bcryptjs';
import { Admin } from '../models/Admin.js';
import { env } from '../config/env.js';
import { ApiError } from '../utils/ApiError.js';
import { audit } from '../services/audit.js';
import { createSession, rotateSession, revokeByToken, revokeAllFor } from '../services/auth/sessionService.js';

export const ADMIN_REFRESH_COOKIE = 'admin_rt';
const COOKIE_PATH = '/api/admin/auth';
const DUMMY_HASH = bcrypt.hashSync('dummy-password-for-timing', 10);

function cookieOptions(expires) {
  return {
    httpOnly: true,
    secure: env.isProd || env.ADMIN_COOKIE_CROSS_SITE,
    sameSite: env.ADMIN_COOKIE_CROSS_SITE ? 'none' : 'strict',
    path: COOKIE_PATH,
    expires,
  };
}

function sendSession(res, admin, { accessToken, refreshToken, refreshExpiresAt }) {
  res.cookie(ADMIN_REFRESH_COOKIE, refreshToken, cookieOptions(refreshExpiresAt));
  // The refresh token is never put in the JSON body for admins.
  res.json({ admin: admin.toPublic(), accessToken });
}

export async function login(req, res) {
  const { email, password } = req.valid.body;
  const admin = await Admin.findOne({ email }).select('+passwordHash +failedLoginAttempts +lockUntil');

  if (admin?.lockUntil && admin.lockUntil > new Date()) {
    await audit(req, { actor: admin._id, actorEmail: email, action: 'admin.login', success: false, metadata: { reason: 'locked' } });
    const minutes = Math.ceil((admin.lockUntil - Date.now()) / 60_000);
    throw ApiError.locked(`Too many failed attempts. Try again in ${minutes} minute(s).`, { code: 'ACCOUNT_LOCKED' });
  }

  const ok = await bcrypt.compare(password, admin?.passwordHash ?? DUMMY_HASH);
  if (!admin || !ok) {
    if (admin) {
      const attempts = (admin.failedLoginAttempts || 0) + 1;
      const update = { failedLoginAttempts: attempts };
      if (attempts >= env.ADMIN_MAX_FAILED_LOGINS) {
        update.lockUntil = new Date(Date.now() + env.ADMIN_LOCK_MINUTES * 60_000);
        update.failedLoginAttempts = 0;
      }
      await Admin.updateOne({ _id: admin._id }, { $set: update });
    }
    await audit(req, { actor: admin?._id ?? null, actorEmail: email, action: 'admin.login', success: false, metadata: { reason: 'bad_credentials' } });
    throw ApiError.unauthorized('Incorrect email or password', { code: 'INVALID_CREDENTIALS' });
  }
  if (admin.status !== 'active') {
    await audit(req, { actor: admin._id, actorEmail: email, action: 'admin.login', success: false, metadata: { reason: 'disabled' } });
    throw ApiError.forbidden('This admin account is disabled', { code: 'ACCOUNT_DISABLED' });
  }

  await Admin.updateOne({ _id: admin._id }, { $set: { failedLoginAttempts: 0, lockUntil: null, lastLoginAt: new Date() } });
  const tokens = await createSession(req, { kind: 'admin', subject: admin, role: admin.role });
  await audit(req, { actor: admin._id, actorEmail: admin.email, action: 'admin.login' });
  sendSession(res, admin, tokens);
}

export async function refresh(req, res) {
  // Custom header forces a CORS preflight, which blocks cross-site form/CSRF style requests.
  if (req.get('x-requested-with') !== 'admin-app') throw ApiError.forbidden('Missing client header');
  try {
    const result = await rotateSession(req, {
      kind: 'admin',
      refreshToken: req.cookies?.[ADMIN_REFRESH_COOKIE],
      loadSubject: (id) => Admin.findOne({ _id: id, status: 'active' }),
    });
    sendSession(res, result.subject, result);
  } catch (err) {
    res.clearCookie(ADMIN_REFRESH_COOKIE, cookieOptions());
    throw err;
  }
}

export async function logout(req, res) {
  await revokeByToken('admin', req.cookies?.[ADMIN_REFRESH_COOKIE]);
  res.clearCookie(ADMIN_REFRESH_COOKIE, cookieOptions());
  res.status(204).end();
}

export async function me(req, res) {
  res.json({ admin: req.admin.toPublic() });
}

export async function changePassword(req, res) {
  const { currentPassword, newPassword } = req.valid.body;
  const admin = await Admin.findById(req.admin._id).select('+passwordHash');
  if (!(await bcrypt.compare(currentPassword, admin.passwordHash))) {
    await audit(req, { action: 'admin.password_change', success: false });
    throw ApiError.badRequest('Current password is incorrect', { code: 'INVALID_CREDENTIALS' });
  }
  admin.passwordHash = await bcrypt.hash(newPassword, env.BCRYPT_ROUNDS);
  admin.passwordChangedAt = new Date();
  await admin.save();
  await revokeAllFor('admin', admin._id, 'password_changed', { exceptSessionId: req.sessionId });
  await audit(req, { action: 'admin.password_change' });
  res.status(204).end();
}
