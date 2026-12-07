import { memo } from 'react';
import { FlatList, Pressable, StyleSheet, Text, View } from 'react-native';
import { router } from 'expo-router';
import { Artwork } from './Artwork';
import { colors, radius, space, type } from '../theme';

export const MediaCard = memo(function MediaCard({ title, subtitle, image, onPress, round, size = 140 }) {
  return (
    <Pressable onPress={onPress} style={({ pressed }) => [{ width: size, gap: 8 }, pressed && { opacity: 0.7 }]} accessibilityRole="button" accessibilityLabel={title}>
      <Artwork uri={image} size={size} radius={radius.md} round={round} icon={round ? 'person' : 'disc'} />
      <View style={round && { alignItems: 'center' }}>
        <Text numberOfLines={1} style={styles.title}>{title}</Text>
        {subtitle ? <Text numberOfLines={1} style={styles.sub}>{subtitle}</Text> : null}
      </View>
    </Pressable>
  );
});

export function Section({ title, onSeeAll, children }) {
  return (
    <View style={{ gap: space(3) }}>
      <View style={styles.header}>
        <Text style={[type.section, { color: colors.text }]}>{title}</Text>
        {onSeeAll ? <Pressable hitSlop={8} onPress={onSeeAll}><Text style={styles.seeAll}>See all</Text></Pressable> : null}
      </View>
      {children}
    </View>
  );
}

export function HorizontalList({ data, renderItem, keyExtractor = (i) => String(i.id) }) {
  return (
    <FlatList
      horizontal
      data={data}
      renderItem={renderItem}
      keyExtractor={keyExtractor}
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={{ paddingHorizontal: space(5), gap: space(3) }}
      initialNumToRender={4}
      windowSize={3}
    />
  );
}

export const openAlbum = (id) => router.push(`/album/${id}`);
export const openArtist = (id) => router.push(`/artist/${id}`);
export const openPlaylist = (id) => router.push(`/playlist/${id}`);

const styles = StyleSheet.create({
  title: { color: colors.text, fontSize: 14, fontWeight: '600' },
  sub: { color: colors.muted, fontSize: 12, marginTop: 2 },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: space(5) },
  seeAll: { color: colors.muted, fontSize: 13, fontWeight: '600' },
});
