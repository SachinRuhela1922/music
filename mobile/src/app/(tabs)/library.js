import { useState } from 'react';
import { FlatList, Pressable, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useQuery } from '@tanstack/react-query';
import { router } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { api } from '../../services/api';
import { useFollowing, useMyPlaylists } from '../../hooks/queries';
import { useDownloads } from '../../downloads/DownloadsContext';
import { Artwork } from '../../components/Artwork';
import { HorizontalList, MediaCard, openArtist } from '../../components/Cards';
import { CreatePlaylistModal } from '../../components/CreatePlaylistModal';
import { useBottomPad } from '../../components/Layout';
import { ErrorState, SongRowSkeleton } from '../../components/States';
import { colors, radius, space, type } from '../../theme';
import { formatBytes, plural } from '../../utils/format';

function Tile({ icon, color, title, subtitle, onPress }) {
  return (
    <Pressable onPress={onPress} style={({ pressed }) => [styles.tile, pressed && { backgroundColor: colors.surface }]} accessibilityRole="button" accessibilityLabel={title}>
      <View style={[styles.tileIcon, { backgroundColor: color }]}><Ionicons name={icon} size={24} color="#fff" /></View>
      <View style={{ flex: 1 }}>
        <Text style={styles.tileTitle}>{title}</Text>
        <Text style={styles.tileSub}>{subtitle}</Text>
      </View>
      <Ionicons name="chevron-forward" size={18} color={colors.faint} />
    </Pressable>
  );
}

export default function LibraryScreen() {
  const playlists = useMyPlaylists();
  const following = useFollowing();
  const favorites = useQuery({ queryKey: ['favorites', 'count'], queryFn: () => api('/me/favorites?limit=1') });
  const dl = useDownloads();
  const pad = useBottomPad({ inTabs: true });
  const [creating, setCreating] = useState(false);

  const header = (
    <View style={{ gap: space(5), paddingBottom: space(3) }}>
      <View style={styles.top}>
        <Text style={[type.display, { color: colors.text, flex: 1 }]}>Your Library</Text>
        <Pressable onPress={() => setCreating(true)} hitSlop={8} accessibilityLabel="Create playlist"><Ionicons name="add" size={30} color={colors.text} /></Pressable>
      </View>
      <View>
        <Tile icon="heart" color="#5b4bdb" title="Liked Songs" subtitle={favorites.data ? plural(favorites.data.total, 'song') : 'Your favourites'} onPress={() => router.push('/liked')} />
        <Tile icon="arrow-down" color="#1f8a70" title="Downloads"
          subtitle={dl.supported ? `${plural(dl.list.length, 'song')} · ${formatBytes(dl.totalBytes)}${dl.jobList.length ? ` · ${dl.jobList.length} in progress` : ''}` : 'Available in the mobile app'}
          onPress={() => router.push('/downloads')} />
        <Tile icon="time" color="#d9822b" title="Recently played" subtitle="Your listening history" onPress={() => router.push('/recent')} />
      </View>
      {following.data?.items?.length ? (
        <View style={{ gap: space(3) }}>
          <Text style={[type.section, { color: colors.text, paddingHorizontal: space(5) }]}>Artists you follow</Text>
          <HorizontalList data={following.data.items} renderItem={({ item }) => (
            <MediaCard round size={110} title={item.name} image={item.thumbUrl} onPress={() => openArtist(item.id)} />
          )} />
        </View>
      ) : null}
      <Text style={[type.section, { color: colors.text, paddingHorizontal: space(5) }]}>Playlists</Text>
    </View>
  );

  return (
    <SafeAreaView edges={['top']} style={{ flex: 1, backgroundColor: colors.bg }}>
      <FlatList
        data={playlists.data?.items ?? []}
        keyExtractor={(p) => String(p.id)}
        ListHeaderComponent={header}
        contentContainerStyle={{ paddingTop: space(3), paddingBottom: pad }}
        renderItem={({ item }) => (
          <Pressable onPress={() => router.push(`/playlist/${item.id}`)} style={({ pressed }) => [styles.tile, pressed && { backgroundColor: colors.surface }]}>
            <Artwork uri={item.coverUrl} size={56} icon="list" />
            <View style={{ flex: 1 }}>
              <Text numberOfLines={1} style={styles.tileTitle}>{item.name}</Text>
              <Text style={styles.tileSub}>{item.isPublic ? 'Public' : 'Private'} · {plural(item.songCount, 'song')}</Text>
            </View>
          </Pressable>
        )}
        ListEmptyComponent={playlists.isLoading ? <SongRowSkeleton /> : playlists.error ? <ErrorState error={playlists.error} onRetry={playlists.refetch} /> : (
          <Pressable onPress={() => setCreating(true)} style={styles.tile}>
            <View style={[styles.tileIcon, { backgroundColor: colors.surface2 }]}><Ionicons name="add" size={26} color={colors.text} /></View>
            <View style={{ flex: 1 }}>
              <Text style={styles.tileTitle}>Create your first playlist</Text>
              <Text style={styles.tileSub}>Collect songs you love in one place</Text>
            </View>
          </Pressable>
        )}
      />
      <CreatePlaylistModal visible={creating} onClose={() => setCreating(false)} onCreated={(p) => router.push(`/playlist/${p.id}`)} />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  top: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: space(5) },
  tile: { flexDirection: 'row', alignItems: 'center', gap: space(3.5), paddingHorizontal: space(5), paddingVertical: space(2) },
  tileIcon: { width: 56, height: 56, borderRadius: radius.sm, alignItems: 'center', justifyContent: 'center' },
  tileTitle: { color: colors.text, fontSize: 16, fontWeight: '700' },
  tileSub: { color: colors.muted, fontSize: 13, marginTop: 2 },
});
