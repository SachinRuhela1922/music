import mongoose from 'mongoose';

// Deletion queue: a provider object is removed by a worker with retries,
// so a temporary provider failure never leaves an orphaned file.
const deletionJobSchema = new mongoose.Schema(
  {
    asset: { type: mongoose.Schema.Types.ObjectId, ref: 'MediaAsset', default: null },
    storageProvider: { type: String, required: true },
    storageAccountId: { type: String, required: true },
    objectKey: { type: String, required: true },
    resourceType: { type: String, required: true },
    deliveryType: { type: String, default: 'upload' },
    fileSize: { type: Number, default: 0 },
    reason: { type: String, default: 'admin_delete' },
    status: { type: String, enum: ['pending', 'processing', 'done', 'failed'], default: 'pending' },
    attempts: { type: Number, default: 0 },
    nextAttemptAt: { type: Date, default: Date.now },
    lockedUntil: { type: Date, default: null },
    lastError: { type: String, default: null },
    completedAt: Date,
    requestedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'Admin', default: null },
  },
  { timestamps: true, collection: 'deletionQueue' },
);

deletionJobSchema.index({ status: 1, nextAttemptAt: 1 });

export const DeletionJob = mongoose.model('DeletionJob', deletionJobSchema);
