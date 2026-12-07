import mongoose from 'mongoose';

const uploadHistorySchema = new mongoose.Schema(
  {
    admin: { type: mongoose.Schema.Types.ObjectId, ref: 'Admin' },
    asset: { type: mongoose.Schema.Types.ObjectId, ref: 'MediaAsset', default: null },
    storageAccountId: { type: String, default: null },
    originalName: String,
    fileSize: Number,
    status: { type: String, enum: ['success', 'failed', 'duplicate', 'rejected'], required: true },
    error: { type: String, default: null },
    attempts: { type: Number, default: 1 },
    durationMs: Number,
  },
  { timestamps: { createdAt: true, updatedAt: false }, collection: 'uploadHistory' },
);

uploadHistorySchema.index({ createdAt: -1 });
uploadHistorySchema.index({ status: 1, createdAt: -1 });
uploadHistorySchema.index({ storageAccountId: 1, createdAt: -1 });

export const UploadHistory = mongoose.model('UploadHistory', uploadHistorySchema);
