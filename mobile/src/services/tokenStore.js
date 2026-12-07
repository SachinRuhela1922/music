import { Platform } from 'react-native';
import * as SecureStore from 'expo-secure-store';

// Refresh token lives in the iOS Keychain / Android Keystore.
// On web (development only) SecureStore is unavailable, so localStorage is used.
const KEY = 'music.refreshToken';
const isWeb = Platform.OS === 'web';

export const tokenStore = {
  async get() {
    if (isWeb) return globalThis.localStorage?.getItem(KEY) ?? null;
    return SecureStore.getItemAsync(KEY);
  },
  async set(token) {
    if (isWeb) return globalThis.localStorage?.setItem(KEY, token);
    return SecureStore.setItemAsync(KEY, token);
  },
  async clear() {
    if (isWeb) return globalThis.localStorage?.removeItem(KEY);
    return SecureStore.deleteItemAsync(KEY);
  },
};
