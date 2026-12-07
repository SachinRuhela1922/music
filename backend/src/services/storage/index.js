import { storageConfig } from '../../config/storage.js';
import { createCloudinaryProvider } from './providers/cloudinaryProvider.js';
import { StorageManager, setStorageManager, getStorageManager } from './storageManager.js';

export function initStorage() {
  const providers = storageConfig.accounts.map(createCloudinaryProvider);
  const manager = new StorageManager(providers, { folder: storageConfig.folder });
  setStorageManager(manager);
  return manager;
}

export { getStorageManager };
