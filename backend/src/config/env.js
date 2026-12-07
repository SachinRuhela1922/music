import 'dotenv/config';
import { z } from 'zod';

const bool = z
  .union([z.boolean(), z.string()])
  .transform((v) => v === true || v === 'true' || v === '1');

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(4000),
  MONGODB_URI: z.string().min(1, 'MONGODB_URI is required'),

  JWT_ACCESS_SECRET: z.string().min(32, 'JWT_ACCESS_SECRET must be at least 32 characters'),
  JWT_ADMIN_ACCESS_SECRET: z.string().min(32, 'JWT_ADMIN_ACCESS_SECRET must be at least 32 characters'),
  JWT_ACCESS_TTL: z.string().default('15m'),
  REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().positive().default(30),
  ADMIN_REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().positive().default(7),

  // Comma-separated list of allowed browser origins (admin web app, Expo web in dev).
  CORS_ORIGINS: z.string().default('http://localhost:5174'),
  // Optional regex for extra allowed origins, e.g. ^https://sachin-music-admin(-[a-z0-9-]+)?.vercel.app$
  CORS_ORIGIN_PATTERN: z.string().optional(),
  // Set true when the backend sits behind a proxy (Render, Nginx) so rate limiting sees real IPs.
  TRUST_PROXY: bool.default(false),
  // Cross-site cookie for the admin refresh token (admin on Vercel, API on Render => true).
  ADMIN_COOKIE_CROSS_SITE: bool.default(false),

  BCRYPT_ROUNDS: z.coerce.number().int().min(10).max(15).default(12),
  ADMIN_MAX_FAILED_LOGINS: z.coerce.number().int().positive().default(5),
  ADMIN_LOCK_MINUTES: z.coerce.number().int().positive().default(15),
});

const parsed = schema.safeParse(process.env);
if (!parsed.success) {
  const issues = parsed.error.issues.map((i) => `  - ${i.path.join('.')}: ${i.message}`).join('\n');
  // Never print values, only which keys are wrong.
  console.error(`Invalid environment configuration:\n${issues}`);
  process.exit(1);
}

export const env = {
  ...parsed.data,
  isProd: parsed.data.NODE_ENV === 'production',
  isTest: parsed.data.NODE_ENV === 'test',
  corsOrigins: parsed.data.CORS_ORIGINS.split(',').map((s) => s.trim()).filter(Boolean),
  corsOriginPattern: parsed.data.CORS_ORIGIN_PATTERN ? new RegExp(parsed.data.CORS_ORIGIN_PATTERN) : null,
};
