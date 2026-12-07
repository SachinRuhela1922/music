import './env.js';
import { z } from 'zod';

// Storage accounts are numbered: CLOUDINARY_ACCOUNT_1_*, CLOUDINARY_ACCOUNT_2_*, ...
// Each is an independent Cloudinary account with its own credentials and quota.
const MAX_ACCOUNTS = 10;
const num = (def) => z.coerce.number().positive().default(def);

const accountSchema = z.object({
  cloudName: z.string().min(1),
  apiKey: z.string().min(1),
  apiSecret: z.string().min(1),
  label: z.string().optional(),
  thresholdPercent: z.coerce.number().min(1).max(100).default(85),
  // Optional own budget in GB, on top of the plan limits Cloudinary reports.
  capacityGb: z.coerce.number().positive().optional(),
});

function readAccounts(source = process.env) {
  const accounts = [];
  const problems = [];
  for (let i = 1; i <= MAX_ACCOUNTS; i++) {
    const p = `CLOUDINARY_ACCOUNT_${i}_`;
    const raw = {
      cloudName: source[`${p}CLOUD_NAME`]?.trim(),
      apiKey: source[`${p}API_KEY`]?.trim(),
      apiSecret: source[`${p}API_SECRET`]?.trim(),
      label: source[`${p}LABEL`]?.trim() || undefined,
      thresholdPercent: source[`${p}THRESHOLD_PERCENT`] || undefined,
      capacityGb: source[`${p}CAPACITY_GB`] || undefined,
    };
    const anySet = raw.cloudName || raw.apiKey || raw.apiSecret;
    if (!anySet) continue;
    const parsed = accountSchema.safeParse(raw);
    if (!parsed.success) {
      problems.push(`${p}*: ${parsed.error.issues.map((x) => `${x.path.join('.')} ${x.message}`).join(', ')}`);
      continue;
    }
    const a = parsed.data;
    accounts.push({
      id: `cloudinary-${i}`,
      priority: i,
      label: a.label || `Cloudinary account ${i}`,
      cloudName: a.cloudName,
      apiKey: a.apiKey,
      apiSecret: a.apiSecret,
      thresholdPercent: a.thresholdPercent,
      capacityBytes: a.capacityGb ? Math.round(a.capacityGb * 1024 ** 3) : null,
    });
  }
  return { accounts, problems };
}

const parsed = z
  .object({
    STORAGE_FOLDER: z.string().default('music-platform'),
    UPLOAD_MAX_AUDIO_MB: num(100),
    UPLOAD_TMP_DIR: z.string().optional(),
  })
  .parse(process.env);

const { accounts, problems } = readAccounts();
if (problems.length) {
  // Name the keys only, never print values.
  console.warn(`[storage] ignoring misconfigured accounts:\n  - ${problems.join('\n  - ')}`);
}

export const storageConfig = {
  accounts,
  folder: parsed.STORAGE_FOLDER,
  maxAudioBytes: Math.round(parsed.UPLOAD_MAX_AUDIO_MB * 1024 * 1024),
  tmpDir: parsed.UPLOAD_TMP_DIR,
};
