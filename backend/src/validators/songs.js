import { z } from 'zod';
import { objectId } from './auth.js';

const boolish = z.union([z.boolean(), z.enum(['true', 'false', '1', '0', 'on', 'off'])]).transform((v) => v === true || v === 'true' || v === '1' || v === 'on');
const optText = (max) => z.string().trim().max(max).optional().transform((v) => (v === '' ? undefined : v));
const date = z.union([z.coerce.date(), z.literal('')]).optional().transform((v) => (v === '' ? undefined : v));

export const songFields = {
  songName: z.string().trim().min(1, 'Song name is required').max(200),
  artistName: z.string().trim().min(1, 'Artist is required').max(120),
  albumTitle: optText(160),
  genre: optText(60),
  language: optText(40),
  releaseDate: date,
  lyrics: z.string().max(20000).optional(),
  description: z.string().max(2000).optional(),
  isPublished: boolish.optional(),
  allowDownload: boolish.optional(),
  accountId: z.string().regex(/^[a-z][a-z0-9]*-\d+$/).optional(),
};

export const createSongSchema = z.object({ ...songFields, audioAssetId: objectId.optional() });
export const updateSongSchema = z
  .object({ ...songFields, songName: songFields.songName.optional(), artistName: songFields.artistName.optional(), albumTitle: z.string().trim().max(160).optional() })
  .omit({ accountId: true })
  .refine((v) => Object.keys(v).length > 0, 'Nothing to update');

export const adminSongsQuery = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(25),
  cursor: objectId.optional(),
  q: z.string().trim().max(100).optional(),
  artist: objectId.optional(),
  album: objectId.optional(),
  genre: z.string().trim().max(60).optional(),
  language: z.string().trim().max(40).optional(),
  published: z.enum(['true', 'false']).optional(),
  accountId: z.string().regex(/^[a-z][a-z0-9]*-\d+$/).optional(),
});

export const bulkIdsSchema = z.object({ ids: z.array(objectId).min(1).max(200) });
export const artistUpdateSchema = z.object({ name: z.string().trim().min(1).max(120).optional(), bio: z.string().max(2000).optional() }).refine((v) => Object.keys(v).length, 'Nothing to update');
export const listQuery = z.object({
  limit: z.coerce.number().int().min(1).max(50).default(15),
  cursor: z.string().max(200).optional(),
});

export const playlistCreateSchema = z.object({
  name: z.string().trim().min(1, 'Name is required').max(100),
  description: z.string().trim().max(500).optional(),
  isPublic: z.boolean().optional(),
});
export const playlistUpdateSchema = playlistCreateSchema.partial().refine((v) => Object.keys(v).length > 0, 'Nothing to update');
export const playlistAddSchema = z.object({ songId: objectId });
export const playlistOrderSchema = z.object({ songIds: z.array(objectId).max(1000) });
export const cursorIdQuery = z.object({
  limit: z.coerce.number().int().min(1).max(50).default(20),
  cursor: z.string().max(40).optional(),
});

/** Defaults applied to every song in a bulk upload (tags / file name fill the rest). */
export const bulkUploadSchema = z.object({
  artistName: optText(120),
  albumTitle: optText(160),
  genre: optText(60),
  language: optText(40),
  isPublished: boolish.optional(),
  allowDownload: boolish.optional(),
  accountId: songFields.accountId,
  // Add the song even if another song already has the same name (the admin approved it).
  allowDuplicateName: boolish.optional(),
});

const sha256 = z.string().regex(/^[a-f0-9]{64}$/i, 'must be a SHA-256 hex digest').transform((v) => v.toLowerCase());
const tagText = (max) => z.string().max(max * 4).optional().nullable().transform((v) => (v ? v.replace(/\s+/g, ' ').trim().slice(0, max) || undefined : undefined));

/** Tags read from the file by the admin's browser (direct uploads). */
export const browserTagsSchema = z.object({
  title: tagText(200), artist: tagText(160), album: tagText(160), genre: tagText(60), language: tagText(60),
  year: z.coerce.number().int().min(1900).max(2100).optional().nullable().catch(undefined),
  lyrics: z.string().max(20000).optional().nullable().catch(undefined),
  duration: z.coerce.number().min(0).max(24 * 3600).optional().nullable().catch(undefined),
  bitrate: z.coerce.number().min(0).max(10_000_000).optional().nullable().catch(undefined),
}).default({});

/** Step 1 of a direct upload: checks + signed upload URLs. */
export const directPrepareSchema = bulkUploadSchema.extend({
  fileName: z.string().trim().min(1).max(255).regex(/\.(mp3|m4a|wav|flac|ogg)$/i, 'Allowed: .mp3, .m4a, .wav, .flac, .ogg'),
  fileSize: z.number().int().positive(),
  checksum: sha256,
  tags: browserTagsSchema,
  withCover: z.boolean().optional(),
});

/** Step 2 of a direct upload: after the browser stored the file(s). */
export const directCompleteSchema = bulkUploadSchema.extend({
  token: z.string().min(20).max(4000),
  tags: browserTagsSchema,
  coverChecksum: sha256.optional(),
  needsOptimize: z.boolean().optional(),
});
