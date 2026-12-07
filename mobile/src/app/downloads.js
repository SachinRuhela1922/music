import { useMemo } from 'react';
import { Alert, FlatList, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useDownloads } from '../downloads/DownloadsContext';
import { usePlayer } from '../player/PlayerContext';
import { Artwork } from '../components/Artwork';
import { BackHeader, IconButton, PlayButtons, useBottomPad } from '../components/Layout';
import { EmptyState } from '../components/States';
import { colors, radius, space, type } from '../theme';
import { formatBytes, plural } from '../utils/format';

function confirm(title, message, onYes) {
  if (Platform.OS === 'web') { if (globalThis.confirm?.(message)) onYes(); return; }
  Alert.alert(title, message, [{ text: 'Cancel', style: 'cancel' }, { text: 'Remove', style: 'destructive', onPress: onYes }]);
}

function JobRow({ job }) {
  const dl = useDownloads();
  const s = job.song;
  const label = job.status === 'failed' ? job.error : job.status === 'paused' ? 'Paused' : job.status === 'queued' ? 'Waiting…' : `${Math.round(job.progress * 100)}%`;
  return (
    <View style={styles.row}>
      <Artwork uri={s.thumbUrl} size={48} />
      <View style={{ flex: 1, minWidth: 0, gap: 4 }}>
        <Text numberOfLines={1} style={styles.title}>{s.songName}</Text>
        <View style={styles.bar}><View style={[styles.fill, { width: `${job.progress * 100}%` }, job.status === 'failed' && { backgroundColor: colors.danger }]} /></View>
        <Text numberOfLines={1} style={[styles.sub, job.status === 'failed' && { color: colors.danger }]}>{label}</Text>
      </View>
      {job.status === 'downloading' ? <IconButton name="pause" onPress={() => dl.pause(s.id)} label="Pause download" /> : null}
      {job.status === 'paused' ? <IconButton name="play" onPress={() => dl.resume(s.id)} label="Resume download" /> : null}
      {job.status === 'failed' ? <IconButton name="refresh" onPress={() => dl.retry(s.id)} label="Retry download" /> : null}
      <IconButton name="close" color={colors.muted} onPress={() => dl.cancel(s.id)} label="Cancel download" />
    </View>
  );
}

export default function DownloadsScreen() {
  const dl = useDownloads();
  const { playQueue, current } = usePlayer();
  const pad = useBottomPad();
  // Use the downloaded artwork so the list works fully offline.
  const songs = useMemo(() => dl.list.map((e) => ({ ...e.song, thumbUrl: e.artUri || e.song.thumbUrl, coverUrl: e.artUri || e.song.coverUrl })), [dl.list]);

  if (!dl.supported) {
    return (
      <View style={{ flex: 1, backgroundColor: colors.bg }}>
        <BackHeader title="Downloads" />
        <EmptyState icon="phone-portrait-outline" title="Downloads need the mobile app" message="Offline downloads are available in the Android and iOS app, not in the web browser." />
      </View>
    );
  }

  const header = (
    <View style={{ gap: space(4), paddingBottom: space(3) }}>
      <View style={{ paddingHorizontal: space(5), gap: 4 }}>
        <Text style={[type.display, { color: colors.text }]}>Downloads</Text>
        <Text style={{ color: colors.muted }}>{plural(songs.length, 'song')} · {formatBytes(dl.totalBytes)} on this device · plays offline</Text>
      </View>
      <PlayButtons disabled={!songs.length} onPlay={() => playQueue(songs, 0)} onShuffle={() => playQueue(songs, 0, { shuffle: true })} />
      {dl.jobList.length ? (
        <View>
          <Text style={[type.section, { color: colors.text, paddingHorizontal: space(5), marginBottom: space(1) }]}>In progress</Text>
          {dl.jobList.map((j) => <JobRow key={j.song.id} job={j} />)}
        </View>
      ) : null}
      {songs.length ? <Text style={[type.section, { color: colors.text, paddingHorizontal: space(5) }]}>Downloaded</Text> : null}
    </View>
  );

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <BackHeader title="" right={songs.length ? (
        <IconButton name="trash-outline" label="Remove all downloads" onPress={() => confirm('Remove all downloads?', `Delete ${plural(songs.length, 'song')} (${formatBytes(dl.totalBytes)}) from this device?`, dl.removeAll)} />
      ) : null} />
      <FlatList
        data={songs}
        keyExtractor={(s) => String(s.id)}
        ListHeaderComponent={header}
        contentContainerStyle={{ paddingBottom: pad }}
        renderItem={({ item, index }) => (
          <Pressable onPress={() => playQueue(songs, index)} style={({ pressed }) => [styles.row, pressed && { backgroundColor: colors.surface }]}>
            <Artwork uri={item.thumbUrl} size={48} />
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text numberOfLines={1} style={[styles.title, current?.id === item.id && { color: colors.accent }]}>{item.songName}</Text>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                <Ionicons name="arrow-down-circle" size={13} color={colors.success} />
                <Text numberOfLines={1} style={styles.sub}>{item.artist?.name} · {formatBytes(dl.items[item.id]?.size)}</Text>
              </View>
            </View>
            <IconButton name="trash-outline" color={colors.muted} label={`Remove ${item.songName} download`}
              onPress={() => confirm('Remove download?', `Remove “${item.songName}” from this device?`, () => dl.remove(item.id))} />
          </Pressable>
        )}
        ListEmptyComponent={dl.jobList.length ? null : (
          <EmptyState icon="arrow-down-circle-outline" title="No downloads yet" message="Tap ⋮ on a song and choose Download to listen without internet. Only songs licensed for offline use can be downloaded." />
        )}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: space(3), paddingHorizontal: space(5), paddingVertical: space(2) },
  title: { color: colors.text, fontSize: 15, fontWeight: '600' },
  sub: { color: colors.muted, fontSize: 13 },
  bar: { height: 3, borderRadius: radius.pill, backgroundColor: colors.surface3, overflow: 'hidden' },
  fill: { height: 3, backgroundColor: colors.accent },
});
