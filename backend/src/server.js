import { env } from './config/env.js';
import { connectDB, disconnectDB } from './config/db.js';
import { createApp } from './app.js';
import { initStorage } from './services/storage/index.js';
import { startJobs, stopJobs } from './jobs/index.js';

async function main() {
  await connectDB();
  console.log('[db] connected to MongoDB');
  const storage = initStorage();
  console.log(`[storage] ${storage.ordered.length} account(s) configured: ${storage.ordered.map((p) => p.id).join(', ') || 'none'}`);
  await startJobs();
  const server = createApp().listen(env.PORT, () => console.log(`[api] listening on :${env.PORT} (${env.NODE_ENV})`));

  const shutdown = (signal) => {
    console.log(`[api] ${signal} received, shutting down`);
    stopJobs();
    server.close(async () => {
      await disconnectDB();
      process.exit(0);
    });
    setTimeout(() => process.exit(1), 10_000).unref();
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch((err) => {
  console.error('[api] failed to start:', err.message);
  process.exit(1);
});
