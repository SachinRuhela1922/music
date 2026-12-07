import { rateLimit, ipKeyGenerator } from 'express-rate-limit';
import { env } from '../config/env.js';

const common = {
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  skip: () => env.isTest,
  message: { error: { message: 'Too many requests, please slow down.', code: 'RATE_LIMITED' } },
};

export const apiLimiter = rateLimit({ ...common, windowMs: 60_000, limit: 300 });

// Login/register: per IP + email so one attacker cannot lock out everyone behind one NAT.
export const authLimiter = rateLimit({
  ...common,
  windowMs: 15 * 60_000,
  limit: 20,
  keyGenerator: (req) => `${ipKeyGenerator(req.ip)}|${String(req.body?.email || '').toLowerCase()}`,
});
