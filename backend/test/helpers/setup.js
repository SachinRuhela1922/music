// Must be imported before any src/ module: sets test env vars.
process.env.NODE_ENV = 'test';
process.env.MONGODB_URI = process.env.MONGODB_URI_TEST || 'mongodb://placeholder/test';
process.env.JWT_ACCESS_SECRET = 'test-user-secret-'.padEnd(48, 'x');
process.env.JWT_ADMIN_ACCESS_SECRET = 'test-admin-secret-'.padEnd(48, 'y');
process.env.BCRYPT_ROUNDS = '10';
process.env.ADMIN_MAX_FAILED_LOGINS = '3';
// A test R2 bucket URL, so URL helpers recognise R2 files (no real R2 calls are made in tests).
process.env.R2_ACCOUNT_9_ACCOUNT_ID = '0123456789abcdef0123456789abcdef';
process.env.R2_ACCOUNT_9_ACCESS_KEY_ID = 'test-key';
process.env.R2_ACCOUNT_9_SECRET_ACCESS_KEY = 'test-secret';
process.env.R2_ACCOUNT_9_BUCKET = 'test-bucket';
process.env.R2_ACCOUNT_9_PUBLIC_URL = 'https://pub-test.r2.dev';
