import './env.js';
import { z } from 'zod';

// Storage accounts are numbered and independent, each with its own credentials and quota:
//   R2_ACCOUNT_1_*, R2_ACCOUNT_2_*, ...                 Cloudflare R2 (primary storage)
//   CLOUDINARY_ACCOUNT_1_*, CLOUDINARY_ACCOUNT_2_*, ... Cloudinary (legacy)
// When any R2 account is configured, new uploads go to R2 only; Cloudinary accounts keep
// serving and deleting the files already stored there (and can be migrated with migrate:r2).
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

const r2Schema = z.object({
  accountId: z.string().regex(/^[a-f0-9]{32}$/i, 'must be the 32-character Cloudflare account ID'),
  accessKeyId: z.string().min(1),
  secretAccessKey: z.string().min(1),
  bucket: z.string().min(3),
  publicUrl: z.string().url('must be the bucket public URL, e.g. https://pub-xxxx.r2.dev'),
  label: z.string().optional(),
  thresholdPercent: z.coerce.number().min(1).max(100).default(85),
  // R2 free tier: 10 GB per account.
  capacityGb: z.coerce.number().positive().default(10),
});

function readR2Accounts(source = process.env) {
  const accounts = [];
  const problems = [];
  for (let i = 1; i <= MAX_ACCOUNTS; i++) {
    const p = `R2_ACCOUNT_${i}_`;
    const raw = {
      accountId: source[`${p}ACCOUNT_ID`]?.trim(),
      accessKeyId: source[`${p}ACCESS_KEY_ID`]?.trim(),
      secretAccessKey: source[`${p}SECRET_ACCESS_KEY`]?.trim(),
      bucket: source[`${p}BUCKET`]?.trim(),
      publicUrl: source[`${p}PUBLIC_URL`]?.trim(),
      label: source[`${p}LABEL`]?.trim() || undefined,
      thresholdPercent: source[`${p}THRESHOLD_PERCENT`] || undefined,
      capacityGb: source[`${p}CAPACITY_GB`] || undefined,
    };
    if (!(raw.accountId || raw.accessKeyId || raw.secretAccessKey || raw.bucket)) continue;
    const parsed = r2Schema.safeParse(raw);
    if (!parsed.success) {
      problems.push(`${p}*: ${parsed.error.issues.map((x) => `${x.path.join('.')} ${x.message}`).join(', ')}`);
      continue;
    }
    const a = parsed.data;
    accounts.push({
      type: 'r2',
      id: `r2-${i}`,
      priority: i,
      label: a.label || `Cloudflare R2 account ${i}`,
      accountId: a.accountId,
      accessKeyId: a.accessKeyId,
      secretAccessKey: a.secretAccessKey,
      bucket: a.bucket,
      publicUrl: a.publicUrl,
      thresholdPercent: a.thresholdPercent,
      capacityBytes: Math.round(a.capacityGb * 1024 ** 3),
    });
  }
  return { accounts, problems };
}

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
      type: 'cloudinary',
      id: `cloudinary-${i}`,
      priority: 100 + i,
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
    // How many files are transcoded + uploaded to storage at the same time. Each one runs
    // ffmpeg and buffers upload parts, so keep this at 1 on a 512 MB host (Render free plan).
    MEDIA_CONCURRENCY: z.coerce.number().int().min(1).max(8).default(1),
  })
  .parse(process.env);

const r2 = readR2Accounts();
const legacy = readAccounts();
const problems = [...r2.problems, ...legacy.problems];
// Legacy Cloudinary accounts only take new uploads when no R2 account is configured.
const accounts = [
  ...r2.accounts.map((a) => ({ ...a, acceptsUploads: true })),
  ...legacy.accounts.map((a) => ({ ...a, acceptsUploads: r2.accounts.length === 0 })),
];
if (problems.length) {
  // Name the keys only, never print values.
  console.warn(`[storage] ignoring misconfigured accounts:\n  - ${problems.join('\n  - ')}`);
}

export const storageConfig = {
  accounts,
  folder: parsed.STORAGE_FOLDER,
  maxAudioBytes: Math.round(parsed.UPLOAD_MAX_AUDIO_MB * 1024 * 1024),
  tmpDir: parsed.UPLOAD_TMP_DIR,
  mediaConcurrency: parsed.MEDIA_CONCURRENCY,
};
