import { Router } from 'express';
import * as c from '../controllers/storageController.js';
import { validate } from '../middleware/validate.js';
import { requirePermission } from '../middleware/auth.js';
import { PERMISSIONS as P } from '../config/roles.js';
import { audioUpload, handleUploadErrors } from '../services/upload/audioFile.js';
import { idParam } from '../validators/auth.js';
import { accountParam, assetsQuery, deletionsQuery, historyQuery, storageSettingsSchema, uploadFieldsSchema } from '../validators/storage.js';

// Mounted under /api/admin/storage (requireAdmin already applied).
const r = Router();

r.get('/', requirePermission(P.STORAGE_VIEW), c.overview);
r.post('/accounts/:accountId/test', requirePermission(P.STORAGE_VIEW), validate({ params: accountParam }), c.testConnection);
r.post('/refresh', requirePermission(P.STORAGE_VIEW), c.refreshUsage);
r.patch('/settings', requirePermission(P.STORAGE_MANAGE), validate({ body: storageSettingsSchema }), c.updateSettings);

r.post('/uploads', requirePermission(P.MUSIC_WRITE), audioUpload.single('file'), handleUploadErrors, validate({ body: uploadFieldsSchema }), c.uploadAudio);
r.get('/uploads', requirePermission(P.STORAGE_VIEW), validate({ query: historyQuery }), c.uploadHistory);

r.get('/assets', requirePermission(P.MUSIC_VIEW), validate({ query: assetsQuery }), c.listAssets);
r.delete('/assets/:id', requirePermission(P.MUSIC_DELETE), validate({ params: idParam }), c.deleteAsset);

r.get('/deletions', requirePermission(P.STORAGE_VIEW), validate({ query: deletionsQuery }), c.listDeletions);
r.post('/deletions/:id/retry', requirePermission(P.STORAGE_MANAGE), validate({ params: idParam }), c.retryDeletion);

export default r;
