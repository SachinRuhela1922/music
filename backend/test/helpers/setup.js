// Must be imported before any src/ module: sets test env vars.
process.env.NODE_ENV = 'test';
process.env.MONGODB_URI = process.env.MONGODB_URI_TEST || 'mongodb://placeholder/test';
process.env.JWT_ACCESS_SECRET = 'test-user-secret-'.padEnd(48, 'x');
process.env.JWT_ADMIN_ACCESS_SECRET = 'test-admin-secret-'.padEnd(48, 'y');
process.env.BCRYPT_ROUNDS = '10';
process.env.ADMIN_MAX_FAILED_LOGINS = '3';
