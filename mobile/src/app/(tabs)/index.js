import { useCallback, useMemo, useState } from 'react';
import { ActivityIndicator, FlatList, Pressable, RefreshControl, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useAuth } from '../../context/AuthContext';
import { useHome, useSongsInfinite } from '../../hooks/queries';
import { usePlayer } from '../../player/PlayerContext';
import { SongRow } from '../../components/SongRow';
import { HorizontalList, MediaCard, openAlbum, openArtist, openPlaylist, Section } from '../../components/Cards';
import { Artwork } from '../../components/Artwork';
import { CardRowSkeleton, EmptyState, ErrorState, SongRowSkeleton } from '../../components/States';
import { useBottomPad } from '../../components/Layout';
import { colors, radius, space, type } from '../../theme';
import { greeting, plural } from '../../utils/format';

const GENRE_COLORS = ['#5b4bdb', '#c2416b', '#1f8a70', '#d9822b', '#2c6fbb', '#8e44ad', '#b33939', '#218c74'];

/** Compact 2-column grid of recently played songs (Spotify-style quick picks). */
function QuickGrid({ songs }) {
  const { playQueue } = usePlayer();
  return (
    <View style={styles.grid}>
      {songs.slice(0, 6).map((s, i) => (
        <Pressable key={s.id} onPress={() => playQueue(songs, i)} style={({ pressed }) => [styles.quick, pressed && { opacity: 0.7 }]} accessibilityLabel={`Play ${s.songName}`}>
          <Artwork uri={s.thumbUrl} size={52} radius={0} />
          <Text numberOfLines={2} style={styles.quickText}>{s.songName}</Text>
        </Pressable>
      ))}
    </View>
  );
}

function SongCards({ songs }) {
  const { playQueue } = usePlayer();
  return (
    <HorizontalList data={songs} renderItem={({ item, index }) => (
      <MediaCard title={item.songName} subtitle={item.artist?.name} image={item.thumbUrl} onPress={() => playQueue(songs, index)} />
    )} />
  );
}

function HomeHeader({ home }) {
  const { user, offline } = useAuth();
  const d = home.data;
  return (
    <View style={{ gap: space(7), paddingBottom: space(4) }}>
      <View style={styles.top}>
        <Text style={[type.display, { color: colors.text, flex: 1 }]}>{greeting()}{user?.name ? `, ${user.name.split(' ')[0]}` : ''}</Text>
        <Pressable onPress={() => router.push('/recent')} hitSlop={8} accessibilityLabel="Recently played"><Ionicons name="time-outline" size={26} color={colors.text} /></Pressable>
      </View>
      {offline ? (
        <Pressable onPress={() => router.push('/downloads')} style={styles.offline}>
          <Ionicons name="cloud-offline-outline" size={18} color={colors.text} />
          <Text style={{ color: colors.text, flex: 1 }}>You’re offline. Tap to play your downloads.</Text>
        </Pressable>
      ) : null}

      {home.isLoading ? (
        <View style={{ gap: space(7) }}><CardRowSkeleton /><CardRowSkeleton round /></View>
      ) : home.error ? (
        offline ? null : <ErrorState error={home.error} onRetry={home.refetch} />
      ) : (
        <>
          {d.recentlyPlayed?.length ? <QuickGrid songs={d.recentlyPlayed} /> : null}
          {d.recommended?.length ? <Section title="Made for you"><SongCards songs={d.recommended} /></Section> : null}
          {d.trending?.length ? <Section title="Trending now"><SongCards songs={d.trending} /></Section> : null}
          {d.newReleases?.length ? <Section title="New releases"><SongCards songs={d.newReleases} /></Section> : null}
          {d.popularArtists?.length ? (
            <Section title="Popular artists">
              <HorizontalList data={d.popularArtists} renderItem={({ item }) => (
                <MediaCard round title={item.name} subtitle="Artist" image={item.thumbUrl} onPress={() => openArtist(item.id)} />
              )} />
            </Section>
          ) : null}
          {d.albums?.length ? (
            <Section title="Albums">
              <HorizontalList data={d.albums} renderItem={({ item }) => (
                <MediaCard title={item.title} subtitle={item.artist?.name} image={item.thumbUrl} onPress={() => openAlbum(item.id)} />
              )} />
            </Section>
          ) : null}
          {d.featuredPlaylists?.length ? (
            <Section title="Featured playlists">
              <HorizontalList data={d.featuredPlaylists} renderItem={({ item }) => (
                <MediaCard title={item.name} subtitle={`${item.songCount} songs · ${item.owner?.name ?? ''}`} image={item.coverUrl} onPress={() => openPlaylist(item.id)} />
              )} />
            </Section>
          ) : null}
          {d.genres?.length ? (
            <Section title="Genres">
              <HorizontalList data={d.genres} keyExtractor={(g) => g.name} renderItem={({ item, index }) => (
                <Pressable onPress={() => router.push(`/genre/${encodeURIComponent(item.name)}`)}
                  style={[styles.genre, { backgroundColor: GENRE_COLORS[index % GENRE_COLORS.length] }]} accessibilityLabel={`${item.name} genre`}>
                  <Text style={styles.genreText}>{item.name}</Text>
                  <Text style={{ color: 'rgba(255,255,255,0.8)', fontSize: 12 }}>{plural(item.count, 'song')}</Text>
                </Pressable>
              )} />
            </Section>
          ) : null}
        </>
      )}
      <Text style={[type.section, { color: colors.text, paddingHorizontal: space(5) }]}>All songs</Text>
    </View>
  );
}

export default function HomeScreen() {
  const home = useHome();
  const songs = useSongsInfinite();
  const { playQueue } = usePlayer();
  const pad = useBottomPad({ inTabs: true });
  const [refreshing, setRefreshing] = useState(false);
  const all = useMemo(() => songs.data?.pages.flatMap((p) => p.items) ?? [], [songs.data]);

  const onRefresh = useCallback(async () => {
    setRefreshing(true);
    await Promise.all([home.refetch(), songs.refetch()]);
    setRefreshing(false);
  }, [home, songs]);

  const renderItem = useCallback(({ item, index }) => <SongRow song={item} onPress={() => playQueue(all, index)} />, [all, playQueue]);

  return (
    <SafeAreaView edges={['top']} style={{ flex: 1, backgroundColor: colors.bg }}>
      <FlatList
        data={all}
        keyExtractor={(s) => String(s.id)}
        renderItem={renderItem}
        ListHeaderComponent={<HomeHeader home={home} />}
        ListEmptyComponent={songs.isLoading ? <View>{[0, 1, 2, 3].map((i) => <SongRowSkeleton key={i} />)}</View>
          : songs.error ? null : <EmptyState title="No songs yet" message="Songs appear here as soon as they are published from the admin dashboard." />}
        ListFooterComponent={songs.isFetchingNextPage ? <ActivityIndicator color={colors.accent} style={{ margin: space(4) }} />
          : songs.error && all.length ? <ErrorState error={songs.error} onRetry={songs.fetchNextPage} /> : null}
        onEndReached={() => songs.hasNextPage && !songs.isFetchingNextPage && songs.fetchNextPage()}
        onEndReachedThreshold={0.6}
        contentContainerStyle={{ paddingTop: space(3), paddingBottom: pad }}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.accent} colors={[colors.accent]} />}
        initialNumToRender={10}
        windowSize={7}
        removeClippedSubviews
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  top: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: space(5), gap: space(3) },
  offline: { flexDirection: 'row', alignItems: 'center', gap: space(2), marginHorizontal: space(5), padding: space(3), borderRadius: radius.md, backgroundColor: colors.surface2 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: space(2), paddingHorizontal: space(5) },
  quick: { width: '46%', flexGrow: 1, flexDirection: 'row', alignItems: 'center', gap: space(2.5), backgroundColor: colors.surface2, borderRadius: radius.sm, overflow: 'hidden', paddingRight: space(2) },
  quickText: { flex: 1, color: colors.text, fontWeight: '700', fontSize: 13 },
  genre: { width: 150, height: 90, borderRadius: radius.md, padding: space(3), justifyContent: 'space-between' },
  genreText: { color: '#fff', fontWeight: '800', fontSize: 17 },
});
