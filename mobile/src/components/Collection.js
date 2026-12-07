import { useCallback } from 'react';
import { ActivityIndicator, FlatList, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { usePlayer } from '../player/PlayerContext';
import { Artwork } from './Artwork';
import { SongRow } from './SongRow';
import { BackHeader, PlayButtons, useBottomPad } from './Layout';
import { EmptyState, ErrorState, SongRowSkeleton } from './States';
import { colors, radius, space } from '../theme';

/**
 * Shared layout for album / playlist / genre / liked / history screens:
 * header art + title, play & shuffle, then the song list (virtualised).
 */
export function CollectionScreen({
  title, kicker, subtitle, image, round, icon = 'musical-notes', songs = [], loading, error, onRetry,
  headerRight, actions, extraHeader, footer, empty, onEndReached, loadingMore, songContext, numbered, children,
}) {
  const { playQueue } = usePlayer();
  const pad = useBottomPad();
  const { width } = useWindowDimensions();
  const art = Math.min(width * 0.55, 240);

  const renderItem = useCallback(({ item, index }) => (
    <SongRow song={item} index={index} showArt={!numbered} context={songContext} onPress={() => playQueue(songs, index)} />
  ), [songs, playQueue, songContext, numbered]);

  const header = (
    <View style={{ gap: space(4), paddingBottom: space(3) }}>
      <View style={{ alignItems: 'center', gap: space(4), paddingHorizontal: space(5) }}>
        <Artwork uri={image} size={art} radius={radius.md} round={round} icon={icon} style={styles.shadow} />
        <View style={{ alignItems: 'center', gap: 4 }}>
          {kicker ? <Text style={styles.kicker}>{kicker}</Text> : null}
          <Text style={styles.title} numberOfLines={2}>{title}</Text>
          {subtitle ? <Text style={styles.subtitle} numberOfLines={2}>{subtitle}</Text> : null}
        </View>
      </View>
      <PlayButtons disabled={!songs.length} onPlay={() => playQueue(songs, 0)} onShuffle={() => playQueue(songs, 0, { shuffle: true })} extra={actions} />
      {extraHeader}
    </View>
  );

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <BackHeader title="" right={headerRight} transparent />
      {error && !songs.length ? <ErrorState error={error} onRetry={onRetry} /> : (
        <FlatList
          data={loading ? [] : songs}
          keyExtractor={(s, i) => `${s.id}:${i}`}
          renderItem={renderItem}
          ListHeaderComponent={loading ? <ActivityIndicator color={colors.accent} style={{ margin: space(10) }} /> : header}
          ListEmptyComponent={loading ? <View>{[0, 1, 2].map((i) => <SongRowSkeleton key={i} />)}</View> : (empty ?? <EmptyState title="No songs here yet" />)}
          ListFooterComponent={<View>{loadingMore ? <ActivityIndicator color={colors.accent} style={{ margin: space(4) }} /> : null}{children}{footer}</View>}
          onEndReached={onEndReached}
          onEndReachedThreshold={0.6}
          contentContainerStyle={{ paddingBottom: pad }}
          initialNumToRender={12}
          windowSize={7}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  shadow: { shadowColor: '#000', shadowOpacity: 0.5, shadowRadius: 20, shadowOffset: { width: 0, height: 8 }, elevation: 12 },
  kicker: { color: colors.muted, fontSize: 11, fontWeight: '700', letterSpacing: 1, textTransform: 'uppercase' },
  title: { color: colors.text, fontSize: 26, fontWeight: '800', textAlign: 'center', letterSpacing: -0.4 },
  subtitle: { color: colors.muted, fontSize: 14, textAlign: 'center' },
});
