import { useMemo } from 'react';
import { useInfiniteList } from '../hooks/queries';
import { CollectionScreen } from '../components/Collection';
import { EmptyState } from '../components/States';
import { plural } from '../utils/format';

export default function LikedScreen() {
  const q = useInfiniteList('favorites', '/me/favorites');
  const songs = useMemo(() => q.data?.pages.flatMap((p) => p.items) ?? [], [q.data]);
  const total = q.data?.pages[0]?.total ?? songs.length;
  return (
    <CollectionScreen
      loading={q.isLoading} error={q.error} onRetry={q.refetch} songs={songs}
      icon="heart" kicker="Playlist" title="Liked Songs" subtitle={plural(total, 'song')}
      empty={<EmptyState icon="heart-outline" title="Songs you like appear here" message="Tap the heart on any song to save it." />}
      onEndReached={() => q.hasNextPage && !q.isFetchingNextPage && q.fetchNextPage()} loadingMore={q.isFetchingNextPage}
    />
  );
}
