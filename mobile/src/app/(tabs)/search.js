import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, FlatList, Keyboard, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useGenres, useSearch, useSuggest } from '../../hooks/queries';
import { usePlayer } from '../../player/PlayerContext';
import { SongRow } from '../../components/SongRow';
import { Artwork } from '../../components/Artwork';
import { Chip, useBottomPad } from '../../components/Layout';
import { EmptyState, ErrorState, SongRowSkeleton } from '../../components/States';
import { kv, KEYS } from '../../services/kv';
import { colors, radius, space, type } from '../../theme';
import { plural } from '../../utils/format';

const TYPES = [
  { key: null, label: 'All' },
  { key: 'songs', label: 'Songs' },
  { key: 'artists', label: 'Artists' },
  { key: 'albums', label: 'Albums' },
  { key: 'playlists', label: 'Playlists' },
];
const GENRE_COLORS = ['#5b4bdb', '#c2416b', '#1f8a70', '#d9822b', '#2c6fbb', '#8e44ad', '#b33939', '#218c74'];
const MAX_RECENT = 12;

function useDebounced(value, ms) {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

function ResultRow({ image, round, title, subtitle, onPress, icon }) {
  return (
    <Pressable onPress={onPress} style={({ pressed }) => [styles.row, pressed && { backgroundColor: colors.surface }]} accessibilityRole="button" accessibilityLabel={`${title}, ${subtitle}`}>
      <Artwork uri={image} size={48} round={round} icon={icon} />
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text numberOfLines={1} style={styles.rowTitle}>{title}</Text>
        <Text numberOfLines={1} style={styles.rowSub}>{subtitle}</Text>
      </View>
      <Ionicons name="chevron-forward" size={18} color={colors.faint} />
    </Pressable>
  );
}

export default function SearchScreen() {
  const [text, setText] = useState('');
  const [typeFilter, setTypeFilter] = useState(null);
  const [focused, setFocused] = useState(false);
  const [recent, setRecent] = useState([]);
  const input = useRef(null);
  const q = useDebounced(text.trim(), 300);
  const suggestQ = useDebounced(text.trim(), 150);
  const search = useSearch(q, typeFilter);
  const suggest = useSuggest(focused ? suggestQ : '');
  const genres = useGenres();
  const { playQueue } = usePlayer();
  const pad = useBottomPad({ inTabs: true });

  useEffect(() => { kv.get(KEYS.recentSearches, []).then(setRecent); }, []);

  const remember = useCallback((term) => {
    const t = term.trim();
    if (!t) return;
    setRecent((r) => {
      const next = [t, ...r.filter((x) => x.toLowerCase() !== t.toLowerCase())].slice(0, MAX_RECENT);
      kv.set(KEYS.recentSearches, next);
      return next;
    });
  }, []);
  const clearRecent = () => { setRecent([]); kv.remove(KEYS.recentSearches); };
  const removeRecent = (t) => setRecent((r) => { const next = r.filter((x) => x !== t); kv.set(KEYS.recentSearches, next); return next; });

  const runSearch = (term) => { setText(term); remember(term); Keyboard.dismiss(); input.current?.blur(); };

  const d = search.data;
  const empty = d && !d.songs.length && !d.artists.length && !d.albums.length && !d.playlists.length;
  const showSuggestions = focused && text.trim().length > 0 && suggest.data?.items?.length > 0;

  const sections = useMemo(() => {
    if (!d) return [];
    const out = [];
    const show = (k) => !typeFilter || typeFilter === k;
    if (show('artists') && d.artists.length) {
      out.push({ key: 'h-artists', header: 'Artists' });
      d.artists.forEach((a) => out.push({ key: `a${a.id}`, render: () => (
        <ResultRow round icon="person" image={a.thumbUrl} title={a.name} subtitle={`Artist · ${a.songCount} songs`} onPress={() => { remember(q); router.push(`/artist/${a.id}`); }} />
      ) }));
    }
    if (show('songs') && d.songs.length) {
      out.push({ key: 'h-songs', header: 'Songs' });
      d.songs.forEach((s, i) => out.push({ key: `s${s.id}`, render: () => (
        <SongRow song={s} onPress={() => { remember(q); playQueue(d.songs, i); }} />
      ) }));
    }
    if (show('albums') && d.albums.length) {
      out.push({ key: 'h-albums', header: 'Albums' });
      d.albums.forEach((a) => out.push({ key: `al${a.id}`, render: () => (
        <ResultRow icon="disc" image={a.thumbUrl} title={a.title} subtitle={`Album · ${a.artist?.name ?? ''}`} onPress={() => { remember(q); router.push(`/album/${a.id}`); }} />
      ) }));
    }
    if (show('playlists') && d.playlists.length) {
      out.push({ key: 'h-playlists', header: 'Playlists' });
      d.playlists.forEach((p) => out.push({ key: `p${p.id}`, render: () => (
        <ResultRow icon="list" image={p.coverUrl} title={p.name} subtitle={`Playlist · ${p.owner?.name ?? ''}`} onPress={() => { remember(q); router.push(`/playlist/${p.id}`); }} />
      ) }));
    }
    return out;
  }, [d, typeFilter, q, playQueue, remember]);

  return (
    <SafeAreaView edges={['top']} style={{ flex: 1, backgroundColor: colors.bg }}>
      <View style={styles.head}>
        <Text style={[type.display, { color: colors.text }]}>Search</Text>
        <View style={styles.inputWrap}>
          <Ionicons name="search" size={20} color={colors.bg} />
          <TextInput
            ref={input}
            value={text}
            onChangeText={setText}
            onFocus={() => setFocused(true)}
            onBlur={() => setTimeout(() => setFocused(false), 150)}
            onSubmitEditing={() => runSearch(text)}
            placeholder="Songs, artists, albums, playlists"
            placeholderTextColor="#55556a"
            style={styles.input}
            returnKeyType="search"
            autoCorrect={false}
            autoCapitalize="none"
            accessibilityLabel="Search"
          />
          {text ? <Pressable onPress={() => setText('')} hitSlop={10} accessibilityLabel="Clear search"><Ionicons name="close-circle" size={20} color="#55556a" /></Pressable> : null}
        </View>
        {q ? (
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: space(2) }}>
            {TYPES.map((t) => <Chip key={t.label} label={t.label} active={typeFilter === t.key} onPress={() => setTypeFilter(t.key)} />)}
          </ScrollView>
        ) : null}
      </View>

      {showSuggestions ? (
        <View style={styles.suggestBox}>
          {suggest.data.items.map((s) => (
            <Pressable key={`${s.type}${s.id}`} onPress={() => {
              if (s.type === 'artist') { remember(s.text); router.push(`/artist/${s.id}`); }
              else if (s.type === 'album') { remember(s.text); router.push(`/album/${s.id}`); }
              else runSearch(s.text);
            }} style={styles.suggest}>
              <Ionicons name={s.type === 'artist' ? 'person-outline' : s.type === 'album' ? 'disc-outline' : 'search'} size={18} color={colors.muted} />
              <Text numberOfLines={1} style={{ color: colors.text, flex: 1 }}>{s.text}{s.subtext ? <Text style={{ color: colors.muted }}>  ·  {s.subtext}</Text> : null}</Text>
              <Ionicons name="arrow-up-outline" size={16} color={colors.faint} style={{ transform: [{ rotate: '-45deg' }] }} />
            </Pressable>
          ))}
        </View>
      ) : null}

      {!q ? (
        <ScrollView contentContainerStyle={{ paddingBottom: pad, gap: space(6) }} keyboardShouldPersistTaps="handled">
          {recent.length ? (
            <View style={{ gap: space(1) }}>
              <View style={styles.sectionHead}>
                <Text style={[type.section, { color: colors.text }]}>Recent searches</Text>
                <Pressable onPress={clearRecent} hitSlop={8}><Text style={{ color: colors.muted, fontWeight: '600' }}>Clear all</Text></Pressable>
              </View>
              {recent.map((t) => (
                <Pressable key={t} onPress={() => runSearch(t)} style={styles.recentRow}>
                  <Ionicons name="time-outline" size={20} color={colors.muted} />
                  <Text style={{ color: colors.text, flex: 1, fontSize: 15 }} numberOfLines={1}>{t}</Text>
                  <Pressable onPress={() => removeRecent(t)} hitSlop={10} accessibilityLabel={`Remove ${t}`}><Ionicons name="close" size={18} color={colors.muted} /></Pressable>
                </Pressable>
              ))}
            </View>
          ) : null}
          <View style={{ gap: space(3) }}>
            <Text style={[type.section, { color: colors.text, paddingHorizontal: space(5) }]}>Browse genres</Text>
            {genres.isLoading ? <ActivityIndicator color={colors.accent} /> : genres.error ? <ErrorState error={genres.error} onRetry={genres.refetch} /> : (
              <View style={styles.genreGrid}>
                {genres.data.items.map((g, i) => (
                  <Pressable key={g.name} onPress={() => router.push(`/genre/${encodeURIComponent(g.name)}`)}
                    style={[styles.genre, { backgroundColor: GENRE_COLORS[i % GENRE_COLORS.length] }]}>
                    <Text style={{ color: '#fff', fontWeight: '800', fontSize: 16 }}>{g.name}</Text>
                    <Text style={{ color: 'rgba(255,255,255,0.8)', fontSize: 12 }}>{plural(g.count, 'song')}</Text>
                  </Pressable>
                ))}
                {!genres.data.items.length ? <Text style={{ color: colors.muted, paddingHorizontal: space(5) }}>No genres yet.</Text> : null}
              </View>
            )}
          </View>
        </ScrollView>
      ) : search.isLoading ? (
        <View>{[0, 1, 2, 3, 4].map((i) => <SongRowSkeleton key={i} />)}</View>
      ) : search.error ? (
        <ErrorState error={search.error} onRetry={search.refetch} />
      ) : (
        <FlatList
          data={sections}
          keyExtractor={(i) => i.key}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          renderItem={({ item }) => (item.header
            ? <Text style={[type.section, { color: colors.text, paddingHorizontal: space(5), marginTop: space(5), marginBottom: space(1) }]}>{item.header}</Text>
            : item.render())}
          ListEmptyComponent={empty || (d && !sections.length) ? <EmptyState icon="search" title={`No results for “${q}”`} message="Check the spelling, or try a different word." /> : null}
          ListFooterComponent={search.isFetching ? <ActivityIndicator color={colors.accent} style={{ margin: space(3) }} /> : null}
          contentContainerStyle={{ paddingBottom: pad }}
        />
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  head: { paddingHorizontal: space(5), paddingTop: space(3), paddingBottom: space(3), gap: space(3) },
  inputWrap: { flexDirection: 'row', alignItems: 'center', gap: space(2), backgroundColor: colors.text, borderRadius: radius.md, paddingHorizontal: space(3), height: 48 },
  input: { flex: 1, color: colors.bg, fontSize: 16, height: '100%', outlineStyle: 'none' },
  suggestBox: { marginHorizontal: space(5), backgroundColor: colors.surface2, borderRadius: radius.md, paddingVertical: space(1), marginBottom: space(2) },
  suggest: { flexDirection: 'row', alignItems: 'center', gap: space(3), paddingHorizontal: space(4), paddingVertical: space(3) },
  sectionHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: space(5), marginBottom: space(1) },
  recentRow: { flexDirection: 'row', alignItems: 'center', gap: space(3), paddingHorizontal: space(5), paddingVertical: space(2.5) },
  genreGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: space(3), paddingHorizontal: space(5) },
  genre: { width: '46%', flexGrow: 1, height: 96, borderRadius: radius.md, padding: space(3), justifyContent: 'space-between' },
  row: { flexDirection: 'row', alignItems: 'center', gap: space(3), paddingHorizontal: space(5), paddingVertical: space(2) },
  rowTitle: { color: colors.text, fontSize: 15, fontWeight: '600' },
  rowSub: { color: colors.muted, fontSize: 13 },
});
