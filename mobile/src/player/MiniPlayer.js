import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { router, useSegments } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { Artwork } from '../components/Artwork';
import { usePlayer, usePlaybackStatus } from './PlayerContext';
import { useLike } from '../hooks/queries';
import { colors, MINI_PLAYER_HEIGHT, radius, space, TAB_BAR_HEIGHT } from '../theme';

function Progress() {
  const { position, duration } = usePlaybackStatus();
  const pct = duration > 0 ? Math.min(1, position / duration) : 0;
  return (
    <View style={styles.track}>
      <View style={[styles.fill, { width: `${pct * 100}%` }]} />
    </View>
  );
}

function PlayPause() {
  const { togglePlay } = usePlayer();
  const { playing, buffering } = usePlaybackStatus();
  if (buffering) return <View style={styles.btn}><ActivityIndicator color={colors.text} /></View>;
  return (
    <Pressable onPress={togglePlay} hitSlop={8} style={styles.btn} accessibilityLabel={playing ? 'Pause' : 'Play'}>
      <Ionicons name={playing ? 'pause' : 'play'} size={26} color={colors.text} />
    </Pressable>
  );
}

/** Persistent mini player, floating above the tab bar (or the bottom edge outside tabs). */
export function MiniPlayer() {
  const { current, error } = usePlayer();
  const like = useLike();
  const insets = useSafeAreaInsets();
  const segments = useSegments();
  if (!current || segments[0] === 'player' || segments[0] === '(auth)') return null;
  const inTabs = segments[0] === '(tabs)';
  const bottom = inTabs ? TAB_BAR_HEIGHT + insets.bottom + space(1.5) : insets.bottom + space(2);

  return (
    <View style={[styles.wrap, { bottom }]} pointerEvents="box-none">
      <Pressable onPress={() => router.push('/player')} style={styles.bar} accessibilityRole="button" accessibilityLabel={`Now playing ${current.songName}. Open player`}>
        <Artwork uri={current.thumbUrl} size={44} radius={6} />
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text numberOfLines={1} style={styles.title}>{current.songName}</Text>
          <Text numberOfLines={1} style={[styles.sub, error && { color: colors.danger }]}>{error || current.artist?.name}</Text>
        </View>
        <Pressable onPress={() => like.mutate({ id: current.id, liked: !current.liked })} hitSlop={8} style={styles.btn} accessibilityLabel={current.liked ? 'Unlike' : 'Like'}>
          <Ionicons name={current.liked ? 'heart' : 'heart-outline'} size={22} color={current.liked ? colors.accent : colors.text} />
        </Pressable>
        <PlayPause />
        <Progress />
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { position: 'absolute', left: space(2), right: space(2), alignItems: 'center' },
  bar: {
    width: '100%', maxWidth: 720, height: MINI_PLAYER_HEIGHT - 6, flexDirection: 'row', alignItems: 'center', gap: space(3),
    paddingHorizontal: space(2), borderRadius: radius.md, backgroundColor: colors.surface3, overflow: 'hidden',
    shadowColor: '#000', shadowOpacity: 0.4, shadowRadius: 12, shadowOffset: { width: 0, height: 4 }, elevation: 8,
  },
  title: { color: colors.text, fontWeight: '700', fontSize: 14 },
  sub: { color: colors.muted, fontSize: 12, marginTop: 1 },
  btn: { width: 40, height: 40, alignItems: 'center', justifyContent: 'center' },
  track: { position: 'absolute', left: space(2), right: space(2), bottom: 0, height: 2, backgroundColor: 'rgba(255,255,255,0.15)' },
  fill: { height: 2, backgroundColor: colors.text },
});
