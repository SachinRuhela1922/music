import mongoose from 'mongoose';

// One stored file (audio now; artwork later). The storage mapping is permanent:
// playback and deletion always use storageAccountId + objectKey recorded here.
const mediaAssetSchema = new mongoose.Schema(
  {
    kind: { type: String, enum: ['audio', 'image'], required: true },
    storageProvider: { type: String, required: true },
    storageAccountId: { type: String, required: true, immutable: true },
    bucketName: { type: String, required: true, immutable: true },
    objectKey: { type: String, required: true, immutable: true },
    resourceType: { type: String, required: true },
    deliveryType: { type: String, default: 'upload' },
    publicUrl: String,
    fileSize: Number,
    format: String,
    bitrate: Number,
    duration: Number,
    checksum: { type: String, required: true }, // sha256 of the original bytes
    originalName: String,
    status: { type: String, enum: ['stored', 'deleting', 'deleted', 'migrated'], default: 'stored', index: true },
    uploadedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'Admin' },
    deletedAt: Date,
    // Direct uploads are stored as sent. Files that need converting for streaming (MP3s players
    // cannot seek in, WAV/FLAC) are marked 'pending' and converted in the background.
    optimize: { type: String, enum: ['pending', 'running', 'failed', null], default: null },
    optimizeStartedAt: Date,
  },
  { timestamps: true, collection: 'mediaAssets' },
);

// Duplicate detection: the same bytes cannot be stored twice.
mediaAssetSchema.index({ checksum: 1 }, { unique: true, partialFilterExpression: { status: 'stored' } });
mediaAssetSchema.index({ storageAccountId: 1, status: 1 });
mediaAssetSchema.index({ optimize: 1 }, { partialFilterExpression: { optimize: { $type: 'string' } } });
mediaAssetSchema.index({ storageAccountId: 1, objectKey: 1 }, { unique: true });

export const MediaAsset = mongoose.model('MediaAsset', mediaAssetSchema);
