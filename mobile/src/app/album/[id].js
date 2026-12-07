import { useLocalSearchParams, router } from 'expo-router';
import { Pressable, Text } from 'react-native';
import { useAlbum } from '../../hooks/queries';
import { useDownloads } from '../../downloads/DownloadsContext';
import { useToast } from '../../components/Toast';
import { CollectionScreen } from '../../components/Collection';
import { IconButton } from '../../components/Layout';
import { colors } from '../../theme';
import { formatTime, plural } from '../../utils/format';

export default function AlbumScreen() {
  const { id } = useLocalSearchParams();
  const { data, isLoading, error, refetch } = useAlbum(id);
  const dl = useDownloads();
  const toast = useToast();
  const album = data?.album;
  const songs = data?.songs ?? [];
  const total = songs.reduce((n, s) => n + (s.duration || 0), 0);
  const downloadable = songs.filter((s) => s.allowDownload);
  const year = album?.releaseDate ? new Date(album.releaseDate).getFullYear() : null;

  return (
    <CollectionScreen
      loading={isLoading} error={error} onRetry={refetch} songs={songs} numbered
      image={album?.coverUrl} icon="disc" kicker="Album" title={album?.title}
      subtitle={album && [year, plural(songs.length, 'song'), total ? formatTime(total) : null].filter(Boolean).join(' · ')}
      actions={<>
        {album?.artist?.name ? (
          <Pressable onPress={() => router.push(`/artist/${album.artist.id}`)} hitSlop={6}>
            <Text style={{ color: colors.text, fontWeight: '700' }}>{album.artist.name}</Text>
          </Pressable>
        ) : null}
        {dl.supported && downloadable.length ? (
          <IconButton name="arrow-down-circle-outline" size={26} label="Download album"
            onPress={() => { const r = dl.download(downloadable); toast(r.added ? `Downloading ${plural(r.added, 'song')}` : 'Already downloaded'); }} />
        ) : null}
      </>}
    />
  );
}
