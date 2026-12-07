import mongoose from 'mongoose';

const systemSettingSchema = new mongoose.Schema(
  {
    key: { type: String, required: true, unique: true },
    value: { type: mongoose.Schema.Types.Mixed, default: {} },
    updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'Admin', default: null },
  },
  { timestamps: true, collection: 'systemSettings', minimize: false },
);

export const SystemSetting = mongoose.model('SystemSetting', systemSettingSchema);

const DEFAULTS = {
  storage: { autoSelect: true, manualAccountId: null },
};

export async function getSetting(key) {
  const doc = await SystemSetting.findOne({ key }).lean();
  return { ...DEFAULTS[key], ...(doc?.value || {}) };
}

export async function setSetting(key, value, adminId) {
  const merged = { ...(await getSetting(key)), ...value };
  await SystemSetting.updateOne({ key }, { $set: { value: merged, updatedBy: adminId } }, { upsert: true });
  return merged;
}
