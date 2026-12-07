// Copies every file stored in the legacy Cloudinary accounts into the R2 accounts and repoints
// all songs, covers, albums, artists and playlists to the new copies.
//
//   npm run migrate:r2              keep the Cloudinary copies (safe; delete them later)
//   npm run migrate:r2 -- --delete-old   also queue deletion of the Cloudinary copies
//
// Needs the R2_ACCOUNT_* and CLOUDINARY_ACCOUNT_* variables in backend/.env. Safe to re-run:
// files already moved are skipped.
import '../src/config/env.js';
import { connectDB, disconnectDB } from '../src/config/db.js';
import { initStorage } from '../src/services/storage/index.js';
import { migrateLegacyAssets } from '../src/services/storage/migrate.js';

const deleteOld = process.argv.includes('--delete-old');
await connectDB();
const sm = initStorage();
await sm.syncAccounts();
try {
  const r = await migrateLegacyAssets({ deleteOld, log: (l) => console.log(l) });
  console.log(`\nMigrated ${r.migrated} of ${r.total} file(s).${r.failed.length ? ` ${r.failed.length} failed (re-run to retry).` : ''}`);
  if (deleteOld && r.migrated) {
    const n = await sm.processDeletionJobs({ limit: 10_000 });
    console.log(`Deleted ${n} old Cloudinary file(s).`);
  }
  process.exitCode = r.failed.length ? 1 : 0;
} catch (err) {
  console.error(err.message);
  process.exitCode = 1;
} finally {
  await disconnectDB();
}
