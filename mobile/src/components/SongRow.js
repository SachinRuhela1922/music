import { memo } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Artwork } from './Artwork';
import { useSongActions } from './SongActions';
import { usePlayer, usePlaybackStatus } from '../player/PlayerContext';
import { useDownloads } from '../downloads/DownloadsContext';
import { colors, space } from '../theme';
import { formatTime } from '../utils/format';

function NowPlayingMark({ id }) {
  const { current } = usePlayer();
  const { playing, buffering } = usePlaybackStatus();
  if (current?.id !== id) return null;
  if (buffering) return <ActivityIndicator size="small" color={colors.accent} />;
  return <Ionicons name={playing ? 'volume-high' : 'pause'} size={16} color={colors.accent} />;
}

/**
 * A song in a list. onPress plays it within its list (queue context);
 * the "more" button opens the actions sheet.
 */
export const SongRow = memo(function SongRow({ song, onPress, index, showArt = true, context }) {
  const { current } = usePlayer();
  const { openActions } = useSongActions();
  const dl = useDownloads();
  const active = current?.id === song.id;
  const downloaded = dl.stateOf(song.id) === 'done';
  return (
    <Pressable
      onPress={onPress}
      onLongPress={() => openActions(song, context)}
      style={({ pressed }) => [styles.row, pressed && { backgroundColor: colors.surface }]}
      accessibilityRole="button"
      accessibilityLabel={`${song.songName} by ${song.artist?.name}`}
    >
      {showArt ? <Artwork uri={song.thumbUrl} size={48} /> : <Text style={styles.index}>{index + 1}</Text>}
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text numberOfLines={1} style={[styles.title, active && { color: colors.accent }]}>{song.songName}</Text>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
          {downloaded ? <Ionicons name="arrow-down-circle" size={13} color={colors.success} /> : null}
          <Text numberOfLines={1} style={styles.sub}>{song.artist?.name}{song.duration ? ` · ${formatTime(song.duration)}` : ''}</Text>
        </View>
      </View>
      <NowPlayingMark id={song.id} />
      {song.liked ? <Ionicons name="heart" size={16} color={colors.accent} /> : null}
      <Pressable hitSlop={10} onPress={() => openActions(song, context)} accessibilityLabel="More options" style={{ padding: 4 }}>
        <Ionicons name="ellipsis-vertical" size={18} color={colors.muted} />
      </Pressable>
    </Pressable>
  );
});

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: space(3), paddingHorizontal: space(5), paddingVertical: space(2) },
  title: { color: colors.text, fontSize: 15, fontWeight: '600' },
  sub: { color: colors.muted, fontSize: 13, flexShrink: 1 },
  index: { width: 28, textAlign: 'center', color: colors.muted, fontVariant: ['tabular-nums'] },
});
