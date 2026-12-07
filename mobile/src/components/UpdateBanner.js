import { useEffect } from 'react';
import { AppState, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import * as Updates from 'expo-updates';
import { Ionicons } from '@expo/vector-icons';
import { colors, radius, space } from '../theme';

/**
 * Over-the-air updates (EAS Update) in the installed APK: checks on launch and whenever the app
 * returns to the foreground, downloads in the background, then offers a one-tap restart.
 * Does nothing in Expo Go / development.
 */
export function UpdateBanner() {
  const { isUpdatePending } = Updates.useUpdates();
  const insets = useSafeAreaInsets();

  useEffect(() => {
    if (!Updates.isEnabled || __DEV__) return undefined;
    const check = async () => {
      try {
        const r = await Updates.checkForUpdateAsync();
        if (r.isAvailable) await Updates.fetchUpdateAsync();
      } catch { /* offline: try again next time */ }
    };
    const sub = AppState.addEventListener('change', (s) => s === 'active' && check());
    return () => sub.remove();
  }, []);

  if (!isUpdatePending) return null;
  return (
    <View style={[styles.wrap, { top: insets.top + space(2) }]} pointerEvents="box-none">
      <Pressable onPress={() => Updates.reloadAsync()} style={styles.banner} accessibilityRole="button" accessibilityLabel="Update ready. Restart to apply">
        <Ionicons name="sparkles" size={18} color={colors.onAccent} />
        <Text style={styles.text}>A new version is ready</Text>
        <Text style={[styles.text, { textDecorationLine: 'underline' }]}>Restart</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { position: 'absolute', left: 0, right: 0, alignItems: 'center' },
  banner: { flexDirection: 'row', alignItems: 'center', gap: space(2), backgroundColor: colors.accent, borderRadius: radius.pill, paddingHorizontal: space(4), paddingVertical: space(2.5) },
  text: { color: colors.onAccent, fontWeight: '700' },
});
