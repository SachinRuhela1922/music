import { z } from 'zod';
import mongoose from 'mongoose';
import { ADMIN_ROLES } from '../config/roles.js';

export const email = z.string().trim().toLowerCase().pipe(z.email('Enter a valid email address')).pipe(z.string().max(254));
// bcrypt only uses the first 72 bytes, so cap the length.
export const password = z
  .string()
  .min(8, 'Password must be at least 8 characters')
  .max(72, 'Password must be at most 72 characters')
  .refine((v) => /[A-Za-z]/.test(v) && /\d/.test(v), 'Password must contain letters and numbers');
const name = z.string().trim().min(1, 'Name is required').max(80);
export const objectId = z.string().refine((v) => mongoose.isValidObjectId(v), 'Invalid id');

export const registerSchema = z.object({ name, email, password });
export const loginSchema = z.object({ email, password: z.string().min(1, 'Password is required').max(200) });
export const refreshSchema = z.object({ refreshToken: z.string().min(20).max(200) });
export const updateMeSchema = z
  .object({
    name: name.optional(),
    preferences: z
      .object({
        language: z.string().trim().max(40).nullable().optional(),
        playbackQuality: z.enum(['auto', 'normal', 'high']).optional(),
      })
      .optional(),
  })
  .strict();
export const changePasswordSchema = z.object({
  currentPassword: z.string().min(1).max(200),
  newPassword: password,
});

export const createAdminSchema = z.object({ name, email, password, role: z.enum(ADMIN_ROLES) });
export const updateAdminSchema = z
  .object({
    name: name.optional(),
    role: z.enum(ADMIN_ROLES).optional(),
    status: z.enum(['active', 'disabled']).optional(),
  })
  .strict()
  .refine((v) => Object.keys(v).length > 0, 'Nothing to update');
export const idParam = z.object({ id: objectId });
export const cursorQuery = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(20),
  cursor: objectId.optional(),
});
