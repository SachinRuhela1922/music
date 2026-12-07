import { AuditLog } from '../models/AuditLog.js';
import { requestMeta } from '../utils/requestMeta.js';

// Audit logging must never break the request it is recording.
export async function audit(req, { actorType = 'admin', actor, actorEmail, action, targetType, targetId, success = true, metadata }) {
  try {
    await AuditLog.create({
      actorType,
      actor: actor ?? req.admin?._id ?? req.user?._id ?? null,
      actorEmail: actorEmail ?? req.admin?.email ?? null,
      action,
      targetType,
      targetId: targetId != null ? String(targetId) : null,
      success,
      metadata,
      ...requestMeta(req),
    });
  } catch (err) {
    console.error('[audit] failed to write audit log:', err.message);
  }
}
