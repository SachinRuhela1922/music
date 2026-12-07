import { useMemo } from 'react';
import { Alert, Platform } from 'react-native';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { api } from '../services/api';
import { useInfiniteList } from '../hooks/queries';
import { CollectionScreen } from '../components/Collection';
import { EmptyState } from '../components/States';
import { IconButton } from '../components/Layout';
import { useToast } from '../components/Toast';

export default function RecentScreen() {
  const q = useInfiniteList('history', '/me/history');
  const qc = useQueryClient();
  const toast = useToast();
  // History has one entry per listen; show each song once, most recent first.
  const songs = useMemo(() => {
    const seen = new Set();
    return (q.data?.pages.flatMap((p) => p.items) ?? []).map((h) => h.song).filter((s) => (seen.has(s.id) ? false : seen.add(s.id)));
  }, [q.data]);

  const clear = useMutation({
    mutationFn: () => api('/me/history', { method: 'DELETE' }),
    onSuccess: () => { ['history', 'home', 'recent'].forEach((k) => qc.invalidateQueries({ queryKey: [k] })); toast('Listening history cleared'); },
  });
  const confirmClear = () => {
    if (Platform.OS === 'web') { if (globalThis.confirm?.('Clear your listening history?')) clear.mutate(); return; }
    Alert.alert('Clear history?', 'This removes your listening history. Recommendations will start fresh.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Clear', style: 'destructive', onPress: () => clear.mutate() },
    ]);
  };

  return (
    <CollectionScreen
      loading={q.isLoading} error={q.error} onRetry={q.refetch} songs={songs}
      icon="time" kicker="History" title="Recently played"
      headerRight={songs.length ? <IconButton name="trash-outline" label="Clear history" onPress={confirmClear} /> : null}
      empty={<EmptyState icon="time-outline" title="Nothing played yet" message="Songs you listen to show up here." />}
      onEndReached={() => q.hasNextPage && !q.isFetchingNextPage && q.fetchNextPage()} loadingMore={q.isFetchingNextPage}
    />
  );
}
