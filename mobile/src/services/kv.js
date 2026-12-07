import AsyncStorage from '@react-native-async-storage/async-storage';

// Small JSON key-value helpers for non-secret local state (queue, recent searches, downloads index).
export const kv = {
  async get(key, fallback = null) {
    try {
      const raw = await AsyncStorage.getItem(key);
      return raw == null ? fallback : JSON.parse(raw);
    } catch {
      return fallback;
    }
  },
  async set(key, value) {
    try { await AsyncStorage.setItem(key, JSON.stringify(value)); } catch { /* storage full or unavailable */ }
  },
  async remove(key) {
    try { await AsyncStorage.removeItem(key); } catch { /* ignore */ }
  },
};

export const KEYS = {
  user: 'music.user',
  player: 'music.player.v1',
  recentSearches: 'music.recentSearches',
  downloads: 'music.downloads.v1',
};
