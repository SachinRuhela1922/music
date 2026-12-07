import { Pressable, Text, View } from 'react-native';
import { useLocalSearchParams } from 'expo-router';
import { useArtist, useFollow } from '../../hooks/queries';
import { CollectionScreen } from '../../components/Collection';
import { HorizontalList, MediaCard, openAlbum } from '../../components/Cards';
import { colors, radius, space, type } from '../../theme';
import { plural } from '../../utils/format';

export default function ArtistScreen() {
  const { id } = useLocalSearchParams();
  const { data, isLoading, error, refetch } = useArtist(id);
  const follow = useFollow(id);
  const artist = data?.artist;
  const following = follow.isPending ? follow.variables : artist?.following;
  const followers = (artist?.followerCount ?? 0) + (follow.isPending ? (follow.variables ? 1 : -1) : 0);

  return (
    <CollectionScreen
      loading={isLoading} error={error} onRetry={refetch} songs={data?.topSongs ?? []}
      image={artist?.imageUrl} round icon="person" kicker="Artist" title={artist?.name}
      subtitle={artist && `${plural(Math.max(0, followers), 'follower')} · ${plural(artist.songCount, 'song')}`}
      actions={artist ? (
        <Pressable onPress={() => follow.mutate(!following)} disabled={follow.isPending}
          style={{ borderWidth: 1, borderColor: following ? colors.accent : colors.muted, borderRadius: radius.pill, paddingHorizontal: space(4), height: 34, justifyContent: 'center' }}
          accessibilityRole="button" accessibilityState={{ selected: following }}>
          <Text style={{ color: following ? colors.accent : colors.text, fontWeight: '700' }}>{following ? 'Following' : 'Follow'}</Text>
        </Pressable>
      ) : null}
      extraHeader={data?.topSongs?.length ? <Text style={[type.section, { color: colors.text, paddingHorizontal: space(5), marginTop: space(2) }]}>Popular</Text> : null}
    >
      {data?.albums?.length ? (
        <View style={{ gap: space(3), marginTop: space(6) }}>
          <Text style={[type.section, { color: colors.text, paddingHorizontal: space(5) }]}>Albums</Text>
          <HorizontalList data={data.albums} renderItem={({ item }) => (
            <MediaCard title={item.title} subtitle={item.releaseDate ? String(new Date(item.releaseDate).getFullYear()) : `${item.songCount} songs`} image={item.thumbUrl} onPress={() => openAlbum(item.id)} />
          )} />
        </View>
      ) : null}
      {artist?.bio ? (
        <View style={{ margin: space(5), padding: space(5), backgroundColor: colors.surface, borderRadius: radius.lg, gap: space(2) }}>
          <Text style={[type.section, { color: colors.text }]}>About</Text>
          <Text style={{ color: colors.muted, lineHeight: 21 }}>{artist.bio}</Text>
        </View>
      ) : null}
    </CollectionScreen>
  );
}
