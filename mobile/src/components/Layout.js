import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { router } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { usePlayer } from '../player/PlayerContext';
import { colors, MINI_PLAYER_HEIGHT, radius, space } from '../theme';

/** Bottom padding so the last rows are not hidden behind the mini player (and the home indicator outside tabs). */
export function useBottomPad({ inTabs = false } = {}) {
  const { current } = usePlayer();
  const insets = useSafeAreaInsets();
  return (current ? MINI_PLAYER_HEIGHT + space(2) : 0) + (inTabs ? space(4) : insets.bottom + space(4));
}

export function BackHeader({ title, right, transparent }) {
  const insets = useSafeAreaInsets();
  return (
    <View style={[styles.header, { paddingTop: insets.top + space(1) }, !transparent && { backgroundColor: colors.bg }]}>
      <Pressable onPress={() => (router.canGoBack() ? router.back() : router.replace('/'))} hitSlop={10} style={styles.iconBtn} accessibilityLabel="Back">
        <Ionicons name="chevron-back" size={24} color={colors.text} />
      </Pressable>
      <Text numberOfLines={1} style={styles.title}>{title}</Text>
      <View style={{ minWidth: 40, alignItems: 'flex-end' }}>{right}</View>
    </View>
  );
}

export function PlayButtons({ onPlay, onShuffle, disabled, extra }) {
  return (
    <View style={styles.playRow}>
      {extra}
      <View style={{ flex: 1 }} />
      <Pressable onPress={onShuffle} disabled={disabled} hitSlop={8} style={[styles.round, { backgroundColor: colors.surface2 }, disabled && { opacity: 0.4 }]} accessibilityLabel="Shuffle play">
        <Ionicons name="shuffle" size={22} color={colors.text} />
      </Pressable>
      <Pressable onPress={onPlay} disabled={disabled} style={[styles.round, styles.play, disabled && { opacity: 0.4 }]} accessibilityLabel="Play">
        <Ionicons name="play" size={26} color={colors.onAccent} style={{ marginLeft: 3 }} />
      </Pressable>
    </View>
  );
}

export function Chip({ label, active, onPress, icon }) {
  return (
    <Pressable onPress={onPress} style={[styles.chip, active && { backgroundColor: colors.accent, borderColor: colors.accent }]} accessibilityRole="button" accessibilityState={{ selected: active }}>
      {icon ? <Ionicons name={icon} size={14} color={active ? colors.onAccent : colors.text} /> : null}
      <Text style={{ color: active ? colors.onAccent : colors.text, fontWeight: '600', fontSize: 13 }}>{label}</Text>
    </Pressable>
  );
}

export function IconButton({ name, onPress, color = colors.text, size = 22, label, disabled, style }) {
  return (
    <Pressable onPress={onPress} disabled={disabled} hitSlop={8} accessibilityLabel={label} accessibilityRole="button"
      style={({ pressed }) => [{ padding: 6, opacity: disabled ? 0.35 : pressed ? 0.6 : 1 }, style]}>
      <Ionicons name={name} size={size} color={color} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  header: { flexDirection: 'row', alignItems: 'center', gap: space(2), paddingHorizontal: space(3), paddingBottom: space(2) },
  iconBtn: { width: 40, height: 40, alignItems: 'center', justifyContent: 'center', borderRadius: 20, backgroundColor: 'rgba(0,0,0,0.35)' },
  title: { flex: 1, color: colors.text, fontSize: 17, fontWeight: '700', textAlign: 'center' },
  playRow: { flexDirection: 'row', alignItems: 'center', gap: space(3), paddingHorizontal: space(5) },
  round: { width: 48, height: 48, borderRadius: 24, alignItems: 'center', justifyContent: 'center' },
  play: { width: 56, height: 56, borderRadius: 28, backgroundColor: colors.accent },
  chip: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: space(3.5), height: 34, borderRadius: radius.pill, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface },
});
