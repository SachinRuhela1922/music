import { Router } from 'express';
import * as auth from '../controllers/adminAuthController.js';
import * as mgmt from '../controllers/adminManagementController.js';
import storageRoutes from './storage.routes.js';
import adminSongsRoutes from './adminSongs.routes.js';
import { validate } from '../middleware/validate.js';
import { requireAdmin, requirePermission } from '../middleware/auth.js';
import { authLimiter } from '../middleware/rateLimit.js';
import { PERMISSIONS as P } from '../config/roles.js';
import { loginSchema, changePasswordSchema, createAdminSchema, updateAdminSchema, idParam, cursorQuery } from '../validators/auth.js';

const r = Router();

// Auth (public)
r.post('/auth/login', authLimiter, validate({ body: loginSchema }), auth.login);
r.post('/auth/refresh', auth.refresh);
r.post('/auth/logout', auth.logout);

// Everything below requires an authenticated admin.
r.use(requireAdmin);
r.get('/auth/me', auth.me);
r.post('/auth/change-password', validate({ body: changePasswordSchema }), auth.changePassword);

r.get('/overview', requirePermission(P.DASHBOARD_VIEW), mgmt.overview);

r.get('/admins', requirePermission(P.ADMINS_MANAGE), mgmt.listAdmins);
r.post('/admins', requirePermission(P.ADMINS_MANAGE), validate({ body: createAdminSchema }), mgmt.createAdmin);
r.patch('/admins/:id', requirePermission(P.ADMINS_MANAGE), validate({ params: idParam, body: updateAdminSchema }), mgmt.updateAdmin);

r.get('/audit-logs', requirePermission(P.AUDIT_VIEW), validate({ query: cursorQuery }), mgmt.listAuditLogs);

r.use('/storage', storageRoutes);
r.use('/', adminSongsRoutes);

export default r;
