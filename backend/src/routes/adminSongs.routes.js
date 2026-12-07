import { Router } from 'express';
import * as c from '../controllers/adminSongsController.js';
import { requirePermission } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { PERMISSIONS as P } from '../config/roles.js';
import { audioUpload, songUpload } from '../services/upload/audioFile.js';
import { handleUploadErrors } from '../services/upload/audioFile.js';
import { idParam } from '../validators/auth.js';
import { adminSongsQuery, artistUpdateSchema, bulkIdsSchema, bulkUploadSchema, createSongSchema, updateSongSchema } from '../validators/songs.js';

// Mounted at /api/admin (requireAdmin already applied).
const r = Router();
r.get('/songs/unlinked-audio', requirePermission(P.MUSIC_VIEW), c.listUnlinkedAudio);
r.post('/songs/import-unlinked', requirePermission(P.MUSIC_WRITE), c.importUnlinked);
r.post('/songs/bulk-upload', requirePermission(P.MUSIC_WRITE), audioUpload.single('file'), handleUploadErrors, validate({ body: bulkUploadSchema }), c.bulkUploadOne);
r.get('/songs', requirePermission(P.MUSIC_VIEW), validate({ query: adminSongsQuery }), c.listSongs);
r.get('/songs/filters', requirePermission(P.MUSIC_VIEW), c.filterOptions);
r.get('/songs/:id', requirePermission(P.MUSIC_VIEW), validate({ params: idParam }), c.getSong);
r.post('/songs', requirePermission(P.MUSIC_WRITE), songUpload, handleUploadErrors, validate({ body: createSongSchema }), c.createSong);
r.patch('/songs/:id', requirePermission(P.MUSIC_VIEW), validate({ params: idParam, body: updateSongSchema }), c.updateSong);
r.put('/songs/:id/cover', requirePermission(P.MUSIC_WRITE), songUpload, handleUploadErrors, validate({ params: idParam }), c.replaceCover);
r.put('/songs/:id/audio', requirePermission(P.MUSIC_WRITE), songUpload, handleUploadErrors, validate({ params: idParam }), c.replaceAudio);
r.delete('/songs/:id', requirePermission(P.MUSIC_DELETE), validate({ params: idParam }), c.deleteSong);
r.post('/songs/bulk-delete', requirePermission(P.MUSIC_DELETE), validate({ body: bulkIdsSchema }), c.bulkDelete);
r.post('/songs/bulk/publish', requirePermission(P.MUSIC_PUBLISH), validate({ body: bulkIdsSchema }), c.bulkPublish);
r.post('/songs/bulk/unpublish', requirePermission(P.MUSIC_PUBLISH), validate({ body: bulkIdsSchema }), c.bulkPublish);
r.get('/artists', requirePermission(P.MUSIC_VIEW), c.listArtists);
r.patch('/artists/:id', requirePermission(P.CATALOG_WRITE), validate({ params: idParam, body: artistUpdateSchema }), c.updateArtist);
export default r;
