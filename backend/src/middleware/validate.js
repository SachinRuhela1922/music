import { ApiError } from '../utils/ApiError.js';

// Express 5 makes req.query read-only, so parsed values go on req.valid.{body,query,params}.
export const validate = (schemas) => (req, _res, next) => {
  req.valid = req.valid || {};
  for (const part of ['body', 'query', 'params']) {
    if (!schemas[part]) continue;
    const result = schemas[part].safeParse(req[part] ?? {});
    if (!result.success) {
      const details = result.error.issues.map((i) => ({ field: i.path.join('.'), message: i.message }));
      return next(ApiError.badRequest('Validation failed', { code: 'VALIDATION_ERROR', details }));
    }
    req.valid[part] = result.data;
  }
  next();
};
