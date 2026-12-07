import { Session } from '../../models/Session.js';
import { hashToken, newRefreshToken, signAccessToken } from '../../utils/tokens.js';
import { ApiError } from '../../utils/ApiError.js';
import { env } from '../../config/env.js';
import { requestMeta } from '../../utils/requestMeta.js';

const DAY = 24 * 60 * 60 * 1000;

function ttlDays(kind) {
  return kind === 'admin' ? env.ADMIN_REFRESH_TOKEN_TTL_DAYS : env.REFRESH_TOKEN_TTL_DAYS;
}

export async function createSession(req, { kind, subject, role }) {
  const refreshToken = newRefreshToken();
  const session = await Session.create({
    subjectType: kind,
    subject: subject._id,
    tokenHash: hashToken(refreshToken),
    expiresAt: new Date(Date.now() + ttlDays(kind) * DAY),
    ...requestMeta(req),
  });
  const accessToken = signAccessToken({ sub: subject._id, kind, role, sid: session._id });
  return { accessToken, refreshToken, refreshExpiresAt: session.expiresAt };
}

/**
 * Rotate a refresh token. Returns { session, accessToken, refreshToken } and the caller
 * loads the subject. Reuse of an already-rotated token revokes the whole session.
 */
export async function rotateSession(req, { kind, refreshToken, loadSubject }) {
  if (!refreshToken) throw ApiError.unauthorized('Refresh token missing');
  const hash = hashToken(refreshToken);

  const session = await Session.findOne({ tokenHash: hash, subjectType: kind });
  if (!session) {
    const reused = await Session.findOne({ previousTokenHashes: hash, subjectType: kind });
    if (reused && !reused.revokedAt) {
      reused.revokedAt = new Date();
      reused.revokedReason = 'refresh_token_reuse';
      await reused.save();
    }
    throw ApiError.unauthorized('Session is no longer valid', { code: 'SESSION_INVALID' });
  }
  if (session.revokedAt || session.expiresAt <= new Date()) {
    throw ApiError.unauthorized('Session expired', { code: 'SESSION_INVALID' });
  }

  const subject = await loadSubject(session.subject);
  if (!subject) {
    await revokeSession(session, 'subject_inactive');
    throw ApiError.unauthorized('Account is not active', { code: 'SESSION_INVALID' });
  }

  const nextToken = newRefreshToken();
  // Atomic compare-and-swap so two parallel refreshes cannot both succeed.
  const updated = await Session.findOneAndUpdate(
    { _id: session._id, tokenHash: hash, revokedAt: null },
    {
      $set: { tokenHash: hashToken(nextToken), lastUsedAt: new Date(), ...requestMeta(req) },
      $push: { previousTokenHashes: { $each: [hash], $slice: -20 } },
    },
    { returnDocument: 'after' },
  );
  if (!updated) throw ApiError.unauthorized('Session is no longer valid', { code: 'SESSION_INVALID' });

  const accessToken = signAccessToken({ sub: subject._id, kind, role: subject.role, sid: session._id });
  return { subject, accessToken, refreshToken: nextToken, refreshExpiresAt: updated.expiresAt };
}

export async function revokeByToken(kind, refreshToken, reason = 'logout') {
  if (!refreshToken) return;
  await Session.updateOne(
    { tokenHash: hashToken(refreshToken), subjectType: kind, revokedAt: null },
    { $set: { revokedAt: new Date(), revokedReason: reason } },
  );
}

export async function revokeSession(session, reason) {
  await Session.updateOne({ _id: session._id }, { $set: { revokedAt: new Date(), revokedReason: reason } });
}

export async function revokeAllFor(kind, subjectId, reason, { exceptSessionId } = {}) {
  const filter = { subjectType: kind, subject: subjectId, revokedAt: null };
  if (exceptSessionId) filter._id = { $ne: exceptSessionId };
  await Session.updateMany(filter, { $set: { revokedAt: new Date(), revokedReason: reason } });
}

export async function isSessionActive(sid) {
  if (!sid) return false;
  return Boolean(await Session.exists({ _id: sid, revokedAt: null, expiresAt: { $gt: new Date() } }));
}
