import { useState } from 'react';
import { ActivityIndicator, FlatList, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { router } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { Artwork } from '../components/Artwork';
import { Slider } from '../components/Slider';
import { IconButton } from '../components/Layout';
import { useSongActions } from '../components/SongActions';
import { useToast } from '../components/Toast';
import { usePlayer, usePlaybackStatus } from '../player/PlayerContext';
import { useDownloads } from '../downloads/DownloadsContext';
import { useLike, useSong } from '../hooks/queries';
import { colors, radius, space } from '../theme';
import { formatTime } from '../utils/format';

function Seekbar() {
  const { seek, current } = usePlayer();
  const { position, duration } = usePlaybackStatus();
  const [dragging, setDragging] = useState(null);
  // After a seek, keep showing the target until playback reports it (no jump back while it buffers).
  const [target, setTarget] = useState(null);
  const settled = target != null && (Math.abs(position - target.t) < 1.5 || Date.now() - target.at > 5000 || target.id !== current?.id);
  const shown = dragging ?? (target && !settled ? target.t : position);
  return (
    <View>
      <Slider value={shown} max={duration || 1} onChange={setDragging}
        onCommit={(v) => { setDragging(null); setTarget({ t: v, at: Date.now(), id: current?.id }); seek(v); }} accessibilityLabel="Seek" />
      <View style={styles.times}>
        <Text style={styles.time}>{formatTime(shown)}</Text>
        <Text style={styles.time}>-{formatTime(Math.max(0, duration - shown))}</Text>
      </View>
    </View>
  );
}

function Controls() {
  const p = usePlayer();
  const { playing, buffering } = usePlaybackStatus();
  return (
    <View style={styles.controls}>
      <IconButton name="shuffle" size={24} color={p.shuffle ? colors.accent : colors.text} onPress={p.toggleShuffle} label={p.shuffle ? 'Shuffle on' : 'Shuffle off'} />
      <IconButton name="play-skip-back" size={34} onPress={p.previous} label="Previous" />
      <Pressable onPress={p.togglePlay} style={styles.bigPlay} accessibilityLabel={playing ? 'Pause' : 'Play'}>
        {buffering ? <ActivityIndicator color={colors.bg} /> : <Ionicons name={playing ? 'pause' : 'play'} size={34} color={colors.bg} style={!playing && { marginLeft: 4 }} />}
      </Pressable>
      <IconButton name="play-skip-forward" size={34} onPress={p.next} label="Next" />
      <View>
        <IconButton name="repeat" size={24} color={p.repeat === 'off' ? colors.text : colors.accent} onPress={p.cycleRepeat} label={`Repeat ${p.repeat}`} />
        {p.repeat === 'one' ? <Text style={styles.repeatOne}>1</Text> : null}
      </View>
    </View>
  );
}

function Volume() {
  const { volume, muted, setVolume, toggleMute } = usePlayer();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: space(2) }}>
      <IconButton name={muted || volume === 0 ? 'volume-mute' : 'volume-low'} size={20} color={colors.muted} onPress={toggleMute} label={muted ? 'Unmute' : 'Mute'} />
      <View style={{ flex: 1 }}><Slider value={muted ? 0 : volume} max={1} onCommit={setVolume} onChange={setVolume} accessibilityLabel="Volume" /></View>
      <Ionicons name="volume-high" size={20} color={colors.muted} />
    </View>
  );
}

function Lyrics({ id }) {
  const { data, isLoading } = useSong(id);
  if (isLoading) return <ActivityIndicator color={colors.accent} style={{ margin: space(6) }} />;
  const lyrics = data?.song?.lyrics;
  return (
    <View style={styles.lyricsBox}>
      <Text style={styles.panelTitle}>Lyrics</Text>
      <Text style={styles.lyrics}>{lyrics || 'Lyrics aren’t available for this song.'}</Text>
    </View>
  );
}

function Queue() {
  const { queue, index, goTo, removeFromQueue, clearQueue } = usePlayer();
  const upcoming = queue.map((s, i) => ({ s, i })).filter(({ i }) => i > index);
  return (
    <View style={{ gap: space(2) }}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
        <Text style={styles.panelTitle}>Up next · {upcoming.length}</Text>
        <Pressable onPress={() => { clearQueue(); router.back(); }} hitSlop={8}><Text style={{ color: colors.muted, fontWeight: '600' }}>Clear queue</Text></Pressable>
      </View>
      {upcoming.length === 0 ? <Text style={{ color: colors.muted }}>Nothing queued after this song.</Text> : null}
      <FlatList
        scrollEnabled={false}
        data={upcoming.slice(0, 100)}
        keyExtractor={({ s, i }) => `${s.id}:${i}`}
        renderItem={({ item: { s, i } }) => (
          <Pressable onPress={() => goTo(i)} style={styles.qRow} accessibilityLabel={`Play ${s.songName}`}>
            <Artwork uri={s.thumbUrl} size={40} />
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text numberOfLines={1} style={{ color: colors.text, fontWeight: '600' }}>{s.songName}</Text>
              <Text numberOfLines={1} style={{ color: colors.muted, fontSize: 12 }}>{s.artist?.name}</Text>
            </View>
            <IconButton name="close" size={20} color={colors.muted} onPress={() => removeFromQueue(i)} label={`Remove ${s.songName} from queue`} />
          </Pressable>
        )}
      />
    </View>
  );
}

export default function PlayerScreen() {
  const p = usePlayer();
  const like = useLike();
  const dl = useDownloads();
  const toast = useToast();
  const { openActions } = useSongActions();
  const insets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  const [panel, setPanel] = useState('queue');
  const song = p.current;

  if (!song) {
    return (
      <View style={[styles.screen, { paddingTop: insets.top, alignItems: 'center', justifyContent: 'center' }]}>
        <Text style={{ color: colors.muted }}>Nothing is playing.</Text>
        <Pressable onPress={() => router.back()} style={{ marginTop: space(4) }}><Text style={{ color: colors.accent, fontWeight: '700' }}>Close</Text></Pressable>
      </View>
    );
  }

  const art = Math.min(width - space(14), height * 0.42, 420);
  const dlState = dl.stateOf(song.id);

  return (
    <ScrollView style={styles.screen} contentContainerStyle={{ paddingTop: insets.top + space(2), paddingBottom: insets.bottom + space(8), alignItems: 'center' }}>
      <View style={styles.inner}>
        <View style={styles.top}>
          <IconButton name="chevron-down" size={28} onPress={() => router.back()} label="Close player" />
          <View style={{ flex: 1, alignItems: 'center' }}>
            <Text style={styles.kicker}>PLAYING FROM QUEUE</Text>
            <Text numberOfLines={1} style={{ color: colors.text, fontWeight: '600', fontSize: 13 }}>{song.album?.title || song.artist?.name}</Text>
          </View>
          <IconButton name="ellipsis-horizontal" size={24} onPress={() => openActions(song)} label="More options" />
        </View>

        <Artwork uri={song.coverUrl || song.thumbUrl} size={art} radius={radius.lg} style={{ alignSelf: 'center', marginVertical: space(6) }} />

        <View style={{ flexDirection: 'row', alignItems: 'center', gap: space(3) }}>
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text numberOfLines={1} style={styles.songTitle}>{song.songName}</Text>
            <Pressable onPress={() => { router.back(); router.push(`/artist/${song.artist.id}`); }}>
              <Text numberOfLines={1} style={styles.artist}>{song.artist?.name}</Text>
            </Pressable>
          </View>
          <IconButton name={song.liked ? 'heart' : 'heart-outline'} size={28} color={song.liked ? colors.accent : colors.text}
            onPress={() => like.mutate({ id: song.id, liked: !song.liked })} label={song.liked ? 'Unlike' : 'Like'} />
        </View>

        {p.error ? <Text style={{ color: colors.danger, marginTop: space(2) }}>{p.error}</Text> : null}
        <View style={{ marginTop: space(3) }}><Seekbar /></View>
        <Controls />

        <View style={styles.extras}>
          <Pressable onPress={p.cycleRate} style={styles.pill} accessibilityLabel={`Playback speed ${p.rate}x`}>
            <Text style={{ color: p.rate === 1 ? colors.text : colors.accent, fontWeight: '700' }}>{p.rate}x</Text>
          </Pressable>
          {dl.supported && song.allowDownload ? (
            <Pressable style={styles.pill} disabled={Boolean(dlState)} onPress={() => { dl.download(song); toast('Download started'); }} accessibilityLabel="Download">
              <Ionicons name={dlState === 'done' ? 'checkmark-circle' : 'arrow-down-circle-outline'} size={18} color={dlState === 'done' ? colors.success : colors.text} />
              <Text style={{ color: colors.text, fontWeight: '600' }}>
                {dlState === 'done' ? 'Downloaded' : dlState ? `${Math.round(dl.progressOf(song.id) * 100)}%` : 'Download'}
              </Text>
            </Pressable>
          ) : null}
          <Pressable style={styles.pill} onPress={() => openActions(song)} accessibilityLabel="Add to playlist">
            <Ionicons name="add" size={18} color={colors.text} />
            <Text style={{ color: colors.text, fontWeight: '600' }}>Playlist</Text>
          </Pressable>
        </View>

        <View style={{ marginTop: space(4) }}><Volume /></View>

        <View style={styles.tabs}>
          {['queue', 'lyrics'].map((t) => (
            <Pressable key={t} onPress={() => setPanel(t)} style={[styles.tab, panel === t && styles.tabActive]} accessibilityRole="tab" accessibilityState={{ selected: panel === t }}>
              <Text style={{ color: panel === t ? colors.text : colors.muted, fontWeight: '700' }}>{t === 'queue' ? 'Up next' : 'Lyrics'}</Text>
            </Pressable>
          ))}
        </View>
        {panel === 'queue' ? <Queue /> : <Lyrics id={song.id} />}
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  inner: { width: '100%', maxWidth: 560, paddingHorizontal: space(6) },
  top: { flexDirection: 'row', alignItems: 'center' },
  kicker: { color: colors.muted, fontSize: 10, fontWeight: '700', letterSpacing: 1 },
  songTitle: { color: colors.text, fontSize: 22, fontWeight: '800' },
  artist: { color: colors.muted, fontSize: 16, marginTop: 2 },
  times: { flexDirection: 'row', justifyContent: 'space-between', marginTop: -4, paddingHorizontal: 4 },
  time: { color: colors.muted, fontSize: 12, fontVariant: ['tabular-nums'] },
  controls: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: space(2) },
  bigPlay: { width: 72, height: 72, borderRadius: 36, backgroundColor: colors.text, alignItems: 'center', justifyContent: 'center' },
  repeatOne: { position: 'absolute', right: 2, top: 2, color: colors.accent, fontSize: 9, fontWeight: '800' },
  extras: { flexDirection: 'row', justifyContent: 'center', gap: space(2), marginTop: space(5), flexWrap: 'wrap' },
  pill: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: space(3.5), height: 36, borderRadius: radius.pill, backgroundColor: colors.surface2 },
  tabs: { flexDirection: 'row', gap: space(2), marginTop: space(8), marginBottom: space(3) },
  tab: { paddingVertical: space(2), paddingHorizontal: space(4), borderRadius: radius.pill, backgroundColor: colors.surface },
  tabActive: { backgroundColor: colors.surface3 },
  panelTitle: { color: colors.text, fontSize: 17, fontWeight: '700' },
  qRow: { flexDirection: 'row', alignItems: 'center', gap: space(3), paddingVertical: space(2) },
  lyricsBox: { backgroundColor: colors.surface, borderRadius: radius.lg, padding: space(5), gap: space(3) },
  lyrics: { color: colors.text, fontSize: 17, lineHeight: 28, fontWeight: '600' },
});
