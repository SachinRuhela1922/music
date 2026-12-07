import { z } from 'zod';
import { objectId } from './auth.js';

// "r2-1", "cloudinary-2", ...
export const accountId = z.string().regex(/^[a-z][a-z0-9]*-\d+$/, 'Invalid account id');

export const accountParam = z.object({ accountId });
export const storageSettingsSchema = z
  .object({
    autoSelect: z.boolean().optional(),
    manualAccountId: accountId.nullable().optional(),
  })
  .strict()
  .refine((v) => Object.keys(v).length > 0, 'Nothing to update');
export const uploadFieldsSchema = z.object({ accountId: accountId.optional() });
export const assetsQuery = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(25),
  cursor: objectId.optional(),
  accountId: accountId.optional(),
  status: z.enum(['stored', 'deleting', 'deleted']).default('stored'),
});
export const historyQuery = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(25),
  cursor: objectId.optional(),
  status: z.enum(['success', 'failed', 'duplicate', 'rejected']).optional(),
});
export const deletionsQuery = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(25),
  status: z.enum(['pending', 'processing', 'done', 'failed']).optional(),
});
