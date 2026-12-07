import bcrypt from 'bcryptjs';
import { User } from '../models/User.js';
import { env } from '../config/env.js';
import { ApiError } from '../utils/ApiError.js';
import { createSession, rotateSession, revokeByToken, revokeAllFor } from '../services/auth/sessionService.js';

// Compared against when the email does not exist, so response time does not reveal accounts.
const DUMMY_HASH = bcrypt.hashSync('dummy-password-for-timing', 10);

function authResponse(user, tokens) {
  return { user: user.toPublic(), ...tokens };
}

export async function register(req, res) {
  const { name, email, password } = req.valid.body;
  if (await User.exists({ email })) throw ApiError.conflict('An account with this email already exists', { code: 'EMAIL_TAKEN' });
  const passwordHash = await bcrypt.hash(password, env.BCRYPT_ROUNDS);
  const user = await User.create({ name, email, passwordHash, lastLoginAt: new Date(), lastActiveAt: new Date() });
  const tokens = await createSession(req, { kind: 'user', subject: user });
  res.status(201).json(authResponse(user, tokens));
}

export async function login(req, res) {
  const { email, password } = req.valid.body;
  const user = await User.findOne({ email }).select('+passwordHash');
  const ok = await bcrypt.compare(password, user?.passwordHash ?? DUMMY_HASH);
  if (!user || !ok) throw ApiError.unauthorized('Incorrect email or password', { code: 'INVALID_CREDENTIALS' });
  if (user.status !== 'active') throw ApiError.forbidden('This account has been suspended', { code: 'ACCOUNT_SUSPENDED' });
  user.lastLoginAt = new Date();
  user.lastActiveAt = new Date();
  await user.save();
  const tokens = await createSession(req, { kind: 'user', subject: user });
  res.json(authResponse(user, tokens));
}

export async function refresh(req, res) {
  const result = await rotateSession(req, {
    kind: 'user',
    refreshToken: req.valid.body.refreshToken,
    loadSubject: (id) => User.findOne({ _id: id, status: 'active' }),
  });
  await User.updateOne({ _id: result.subject._id }, { $set: { lastActiveAt: new Date() } });
  res.json(authResponse(result.subject, {
    accessToken: result.accessToken,
    refreshToken: result.refreshToken,
    refreshExpiresAt: result.refreshExpiresAt,
  }));
}

export async function logout(req, res) {
  await revokeByToken('user', req.body?.refreshToken);
  res.status(204).end();
}

export async function me(req, res) {
  res.json({ user: req.user.toPublic() });
}

export async function updateMe(req, res) {
  const { name, preferences } = req.valid.body;
  if (name !== undefined) req.user.name = name;
  if (preferences) {
    for (const [k, v] of Object.entries(preferences)) if (v !== undefined) req.user.preferences[k] = v;
  }
  await req.user.save();
  res.json({ user: req.user.toPublic() });
}

export async function changePassword(req, res) {
  const { currentPassword, newPassword } = req.valid.body;
  const user = await User.findById(req.user._id).select('+passwordHash');
  if (!(await bcrypt.compare(currentPassword, user.passwordHash))) {
    throw ApiError.badRequest('Current password is incorrect', { code: 'INVALID_CREDENTIALS' });
  }
  user.passwordHash = await bcrypt.hash(newPassword, env.BCRYPT_ROUNDS);
  await user.save();
  // Sign out other devices; keep the current one.
  await revokeAllFor('user', user._id, 'password_changed', { exceptSessionId: req.sessionId });
  res.status(204).end();
}
