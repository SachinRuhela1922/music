import mongoose from 'mongoose';

// Live state of each configured storage account. Credentials are NEVER stored here.
const usageSchema = new mongoose.Schema(
  {
    plan: String,
    reportedAt: Date, // when the provider last computed these numbers
    fetchedAt: Date, // when we fetched them
    storageBytes: Number,
    bandwidthBytes: Number,
    creditsUsed: Number,
    creditsLimit: Number,
    creditsUsedPercent: Number,
    resources: Number,
    maxFileBytes: Number,
  },
  { _id: false },
);

const storageAccountSchema = new mongoose.Schema(
  {
    accountId: { type: String, required: true, unique: true }, // "r2-1", "cloudinary-1"
    provider: { type: String, required: true },
    label: String,
    bucketName: String, // R2 bucket or Cloudinary cloud name
    priority: { type: Number, required: true },
    configured: { type: Boolean, default: true },
    thresholdPercent: Number,
    capacityBytes: { type: Number, default: null },
    acceptsUploads: { type: Boolean, default: true }, // false: legacy account, existing files only
    status: { type: String, enum: ['unknown', 'healthy', 'unhealthy'], default: 'unknown' },
    lastCheckedAt: Date,
    lastError: { type: String, default: null },
    latencyMs: Number,
    usage: { type: usageSchema, default: null },
    // Bytes uploaded since the last usage snapshot: the provider's numbers lag behind.
    bytesSinceSnapshot: { type: Number, default: 0 },
    // Our own tracking of what this platform has stored in the account.
    fileCount: { type: Number, default: 0 },
    storedBytes: { type: Number, default: 0 },
    lastUploadAt: Date,
  },
  { timestamps: true, collection: 'storageAccounts' },
);

export const StorageAccount = mongoose.model('StorageAccount', storageAccountSchema);
