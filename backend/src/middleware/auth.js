import { User } from '../models/User.js';
import { Admin } from '../models/Admin.js';
import { verifyAccessToken } from '../utils/tokens.js';
import { ApiError } from '../utils/ApiError.js';
import { hasPermission } from '../config/roles.js';
import { isSessionActive } from '../services/auth/sessionService.js';

function bearer(req) {
  const h = req.get('authorization') || '';
  return h.startsWith('Bearer ') ? h.slice(7).trim() : null;
}

function decode(token, kind) {
  try {
    return verifyAccessToken(token, kind);
  } catch (err) {
    const code = err.name === 'TokenExpiredError' ? 'TOKEN_EXPIRED' : 'TOKEN_INVALID';
    throw ApiError.unauthorized(code === 'TOKEN_EXPIRED' ? 'Access token expired' : 'Invalid access token', { code });
  }
}

async function loadUser(req, { required }) {
  const token = bearer(req);
  if (!token) {
    if (required) throw ApiError.unauthorized();
    return;
  }
  const payload = decode(token, 'user');
  const user = await User.findById(payload.sub);
  if (!user || user.status !== 'active') throw ApiError.unauthorized('Account is not active', { code: 'TOKEN_INVALID' });
  req.user = user;
  req.sessionId = payload.sid;
}

export const requireUser = async (req, _res, next) => {
  await loadUser(req, { required: true });
  next();
};

// For public endpoints that personalise results when a user is signed in.
export const optionalUser = async (req, _res, next) => {
  await loadUser(req, { required: false });
  next();
};

export const requireAdmin = async (req, _res, next) => {
  const token = bearer(req);
  if (!token) throw ApiError.unauthorized();
  const payload = decode(token, 'admin');
  const [admin, active] = await Promise.all([Admin.findById(payload.sub), isSessionActive(payload.sid)]);
  if (!active) throw ApiError.unauthorized('Session revoked', { code: 'TOKEN_INVALID' });
  if (!admin || admin.status !== 'active') throw ApiError.unauthorized('Account is not active', { code: 'TOKEN_INVALID' });
  req.admin = admin;
  req.sessionId = payload.sid;
  next();
};

export const requirePermission = (...permissions) => (req, _res, next) => {
  if (!req.admin) throw ApiError.unauthorized();
  const ok = permissions.every((p) => hasPermission(req.admin.role, p));
  if (!ok) throw ApiError.forbidden();
  next();
};
