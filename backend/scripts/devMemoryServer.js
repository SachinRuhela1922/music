// Local smoke-test helper: runs the API against a throwaway in-memory MongoDB and seeds a
// Super Admin from SMOKE_ADMIN_EMAIL / SMOKE_ADMIN_PASSWORD. Never use for real data.
import { MongoMemoryServer } from 'mongodb-memory-server';
process.env.NODE_ENV ||= 'development';
process.env.JWT_ACCESS_SECRET ||= 'local-smoke-user-secret'.padEnd(48, '.');
process.env.JWT_ADMIN_ACCESS_SECRET ||= 'local-smoke-admin-secret'.padEnd(48, '.');
const mongod = await MongoMemoryServer.create();
process.env.MONGODB_URI = mongod.getUri('music_smoke');

const { default: bcrypt } = await import('bcryptjs');
const { connectDB } = await import('../src/config/db.js');
const { Admin } = await import('../src/models/Admin.js');
const { createApp } = await import('../src/app.js');
const { env } = await import('../src/config/env.js');

await connectDB();
const { initStorage } = await import('../src/services/storage/index.js');
const { startJobs } = await import('../src/jobs/index.js');
if (process.argv.includes('--fake-storage')) {
  // UI testing without real credentials: two in-memory fake accounts. Dev script only.
  const { fakeProvider } = await import('../test/helpers/fakeProvider.js');
  const { StorageManager, setStorageManager } = await import('../src/services/storage/storageManager.js');
  setStorageManager(new StorageManager([fakeProvider(1), fakeProvider(2)]));
  console.log('[smoke] using FAKE storage accounts');
} else initStorage();
await startJobs();
if (process.env.SMOKE_ADMIN_EMAIL && process.env.SMOKE_ADMIN_PASSWORD) {
  await Admin.create({ name: 'Smoke Admin', email: process.env.SMOKE_ADMIN_EMAIL, role: 'super_admin', passwordHash: await bcrypt.hash(process.env.SMOKE_ADMIN_PASSWORD, 10) });
}
createApp().listen(env.PORT, () => console.log(`[smoke] API on :${env.PORT} with in-memory MongoDB`));
