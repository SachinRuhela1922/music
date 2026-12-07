import { useMemo } from 'react';
import { useLocalSearchParams } from 'expo-router';
import { useSongsInfinite } from '../../hooks/queries';
import { CollectionScreen } from '../../components/Collection';

export default function GenreScreen() {
  const { name } = useLocalSearchParams();
  const genre = decodeURIComponent(String(name));
  const q = useSongsInfinite({ genre, sort: 'popular' });
  const songs = useMemo(() => q.data?.pages.flatMap((p) => p.items) ?? [], [q.data]);
  return (
    <CollectionScreen
      loading={q.isLoading} error={q.error} onRetry={q.refetch} songs={songs}
      icon="musical-notes" kicker="Genre" title={genre} subtitle="Most played first" image={songs[0]?.coverUrl}
      onEndReached={() => q.hasNextPage && !q.isFetchingNextPage && q.fetchNextPage()} loadingMore={q.isFetchingNextPage}
    />
  );
}
