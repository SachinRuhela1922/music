import { storageConfig } from '../../config/storage.js';
import { createCloudinaryProvider } from './providers/cloudinaryProvider.js';
import { createR2Provider } from './providers/r2Provider.js';
import { StorageManager, setStorageManager, getStorageManager } from './storageManager.js';

export function initStorage() {
  const providers = storageConfig.accounts.map((a) => {
    const p = a.type === 'r2' ? createR2Provider(a) : createCloudinaryProvider(a);
    return { ...p, acceptsUploads: a.acceptsUploads };
  });
  const manager = new StorageManager(providers, { folder: storageConfig.folder });
  setStorageManager(manager);
  return manager;
}

export { getStorageManager };
