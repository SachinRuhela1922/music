import mongoose from 'mongoose';

// One document per refresh-token *family* (= one login on one device).
// The token is rotated on every refresh. If a token older than the current one is presented,
// we treat it as theft and revoke the whole family.
const sessionSchema = new mongoose.Schema(
  {
    subjectType: { type: String, enum: ['user', 'admin'], required: true },
    subject: { type: mongoose.Schema.Types.ObjectId, required: true },
    tokenHash: { type: String, required: true, unique: true },
    previousTokenHashes: { type: [String], default: [], select: false },
    expiresAt: { type: Date, required: true },
    revokedAt: { type: Date, default: null },
    revokedReason: { type: String, default: null },
    ip: String,
    userAgent: String,
    lastUsedAt: { type: Date, default: Date.now },
  },
  { timestamps: true, collection: 'sessions' },
);

sessionSchema.index({ subjectType: 1, subject: 1, revokedAt: 1 });
sessionSchema.index({ previousTokenHashes: 1 });
// MongoDB removes expired sessions automatically.
sessionSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export const Session = mongoose.model('Session', sessionSchema);
