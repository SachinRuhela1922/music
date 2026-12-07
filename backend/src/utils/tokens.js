import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import { env } from '../config/env.js';

const ISSUER = 'music-platform';

export function signAccessToken({ sub, kind, role, sid }) {
  const secret = kind === 'admin' ? env.JWT_ADMIN_ACCESS_SECRET : env.JWT_ACCESS_SECRET;
  return jwt.sign({ kind, role, sid }, secret, {
    subject: String(sub),
    expiresIn: env.JWT_ACCESS_TTL,
    issuer: ISSUER,
    audience: kind,
  });
}

export function verifyAccessToken(token, kind) {
  const secret = kind === 'admin' ? env.JWT_ADMIN_ACCESS_SECRET : env.JWT_ACCESS_SECRET;
  return jwt.verify(token, secret, { issuer: ISSUER, audience: kind, algorithms: ['HS256'] });
}

// Refresh tokens are opaque random strings; only their SHA-256 hash is stored.
export function newRefreshToken() {
  return crypto.randomBytes(48).toString('base64url');
}

export function hashToken(token) {
  return crypto.createHash('sha256').update(token).digest('hex');
}
