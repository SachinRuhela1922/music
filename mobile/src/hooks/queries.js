import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../services/api';
import { usePlayer } from '../player/PlayerContext';

const qs = (params) => {
  const p = Object.entries(params).filter(([, v]) => v != null && v !== '');
  return p.length ? `?${new URLSearchParams(p).toString()}` : '';
};

export const useHome = () => useQuery({ queryKey: ['home'], queryFn: () => api('/home') });

/** Cursor-paginated songs: 15 per page, next page fetched near the end of the list. */
export function useSongsInfinite(params = {}) {
  return useInfiniteQuery({
    queryKey: ['songs', params],
    queryFn: ({ pageParam }) => api(`/songs${qs({ limit: 15, ...params, cursor: pageParam })}`),
    initialPageParam: null,
    getNextPageParam: (last) => last.nextCursor,
  });
}

export const useAlbum = (id) => useQuery({ queryKey: ['album', id], queryFn: () => api(`/albums/${id}`), enabled: Boolean(id) });
export const useArtist = (id) => useQuery({ queryKey: ['artist', id], queryFn: () => api(`/artists/${id}`), enabled: Boolean(id) });
export const usePlaylist = (id) => useQuery({ queryKey: ['playlist', id], queryFn: () => api(`/playlists/${id}`), enabled: Boolean(id) });
export const useSong = (id) => useQuery({ queryKey: ['song', id], queryFn: () => api(`/songs/${id}`), enabled: Boolean(id) });
export const useMyPlaylists = () => useQuery({ queryKey: ['my-playlists'], queryFn: () => api('/me/playlists') });
export const useGenres = () => useQuery({ queryKey: ['genres'], queryFn: () => api('/genres'), staleTime: 10 * 60_000 });
export const useFollowing = () => useQuery({ queryKey: ['following'], queryFn: () => api('/me/following') });
export const useRecent = () => useQuery({ queryKey: ['recent'], queryFn: () => api('/me/recently-played?limit=50') });

export function useInfiniteList(key, path) {
  return useInfiniteQuery({
    queryKey: [key],
    queryFn: ({ pageParam }) => api(`${path}${qs({ limit: 20, cursor: pageParam })}`),
    initialPageParam: null,
    getNextPageParam: (last) => last.nextCursor,
  });
}

export const useSearch = (q, type) =>
  useQuery({
    queryKey: ['search', q, type ?? 'all'],
    queryFn: ({ signal }) => api(`/search${qs({ q, type, limit: type ? 30 : 6 })}`, { signal }),
    enabled: q.length > 0,
    placeholderData: (prev) => prev,
  });

export const useSuggest = (q) =>
  useQuery({
    queryKey: ['suggest', q],
    queryFn: ({ signal }) => api(`/search/suggest${qs({ q })}`, { signal }),
    enabled: q.length > 0,
    staleTime: 60_000,
    placeholderData: (prev) => prev,
  });

/** Like/unlike with optimistic UI; also updates the song inside the player queue. */
export function useLike() {
  const qc = useQueryClient();
  const { patchSong } = usePlayer();
  return useMutation({
    mutationFn: ({ id, liked }) => api(`/me/favorites/${id}`, { method: liked ? 'PUT' : 'DELETE' }),
    onMutate: ({ id, liked }) => patchSong(id, { liked }),
    onError: (_e, { id, liked }) => patchSong(id, { liked: !liked }),
    onSettled: () => {
      ['favorites', 'home', 'song', 'album', 'artist', 'playlist', 'search', 'songs'].forEach((k) => qc.invalidateQueries({ queryKey: [k] }));
    },
  });
}

export function useFollow(artistId) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (follow) => api(`/artists/${artistId}/follow`, { method: follow ? 'PUT' : 'DELETE' }),
    onSettled: () => {
      qc.invalidateQueries({ queryKey: ['artist', artistId] });
      qc.invalidateQueries({ queryKey: ['following'] });
    },
  });
}
