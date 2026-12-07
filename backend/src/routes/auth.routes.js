import { Router } from 'express';
import * as c from '../controllers/authController.js';
import { validate } from '../middleware/validate.js';
import { requireUser } from '../middleware/auth.js';
import { authLimiter } from '../middleware/rateLimit.js';
import { registerSchema, loginSchema, refreshSchema, updateMeSchema, changePasswordSchema } from '../validators/auth.js';

const r = Router();
r.post('/register', authLimiter, validate({ body: registerSchema }), c.register);
r.post('/login', authLimiter, validate({ body: loginSchema }), c.login);
r.post('/refresh', validate({ body: refreshSchema }), c.refresh);
r.post('/logout', c.logout);
r.get('/me', requireUser, c.me);
r.patch('/me', requireUser, validate({ body: updateMeSchema }), c.updateMe);
r.post('/change-password', requireUser, validate({ body: changePasswordSchema }), c.changePassword);
export default r;
