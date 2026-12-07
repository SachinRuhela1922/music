import mongoose from 'mongoose';

const auditLogSchema = new mongoose.Schema(
  {
    actorType: { type: String, enum: ['admin', 'user', 'system'], required: true },
    actor: { type: mongoose.Schema.Types.ObjectId, default: null },
    actorEmail: { type: String, default: null },
    action: { type: String, required: true }, // e.g. "admin.login", "admin.create"
    targetType: { type: String, default: null },
    targetId: { type: String, default: null },
    success: { type: Boolean, default: true },
    metadata: { type: mongoose.Schema.Types.Mixed, default: {} },
    ip: String,
    userAgent: String,
  },
  { timestamps: { createdAt: true, updatedAt: false }, collection: 'auditLogs' },
);

auditLogSchema.index({ createdAt: -1 });
auditLogSchema.index({ actor: 1, createdAt: -1 });
auditLogSchema.index({ action: 1, createdAt: -1 });

export const AuditLog = mongoose.model('AuditLog', auditLogSchema);
