import { createContext, useCallback, useContext, useMemo, useState } from 'react';
import { ActivityIndicator, Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { router } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { api } from '../services/api';
import { usePlayer } from '../player/PlayerContext';
import { useDownloads } from '../downloads/DownloadsContext';
import { useLike, useMyPlaylists } from '../hooks/queries';
import { useToast } from './Toast';
import { Artwork } from './Artwork';
import { colors, radius, space } from '../theme';

const Ctx = createContext({ openActions: () => {} });

function Action({ icon, label, onPress, color = colors.text, disabled }) {
  return (
    <Pressable onPress={onPress} disabled={disabled} style={({ pressed }) => [styles.action, pressed && { backgroundColor: colors.surface2 }, disabled && { opacity: 0.4 }]} accessibilityRole="button">
      <Ionicons name={icon} size={22} color={color} />
      <Text style={[styles.actionText, { color }]}>{label}</Text>
    </Pressable>
  );
}

function PlaylistPicker({ song, onDone }) {
  const { data, isLoading } = useMyPlaylists();
  const qc = useQueryClient();
  const toast = useToast();
  const [name, setName] = useState('');
  const add = useMutation({
    mutationFn: async ({ playlistId, newName }) => {
      let id = playlistId;
      if (!id) id = (await api('/playlists', { method: 'POST', body: { name: newName } })).playlist.id;
      await api(`/playlists/${id}/songs`, { method: 'POST', body: { songId: song.id } });
    },
    onSuccess: () => { toast('Added to playlist'); qc.invalidateQueries({ queryKey: ['my-playlists'] }); qc.invalidateQueries({ queryKey: ['playlist'] }); onDone(); },
    onError: (e) => toast(e.code === 'ALREADY_IN_PLAYLIST' ? 'Already in that playlist' : e.message),
  });
  return (
    <View style={{ gap: space(2) }}>
      <View style={{ flexDirection: 'row', gap: space(2), paddingHorizontal: space(5) }}>
        <TextInput value={name} onChangeText={setName} placeholder="New playlist name" placeholderTextColor={colors.muted}
          style={styles.input} onSubmitEditing={() => name.trim() && add.mutate({ newName: name.trim() })} returnKeyType="done" />
        <Pressable onPress={() => name.trim() && add.mutate({ newName: name.trim() })} style={[styles.createBtn, !name.trim() && { opacity: 0.5 }]} disabled={!name.trim() || add.isPending}>
          <Text style={{ color: colors.onAccent, fontWeight: '700' }}>Create</Text>
        </Pressable>
      </View>
      {isLoading ? <ActivityIndicator color={colors.accent} style={{ margin: space(4) }} /> : (
        <ScrollView style={{ maxHeight: 280 }}>
          {data?.items?.map((p) => (
            <Action key={p.id} icon="list" label={`${p.name}  ·  ${p.songCount}`} onPress={() => add.mutate({ playlistId: p.id })} disabled={add.isPending} />
          ))}
          {!data?.items?.length ? <Text style={{ color: colors.muted, paddingHorizontal: space(5), paddingVertical: space(3) }}>No playlists yet. Create one above.</Text> : null}
        </ScrollView>
      )}
    </View>
  );
}

export function SongActionsProvider({ children }) {
  const [state, setState] = useState(null); // { song, context, mode }
  const insets = useSafeAreaInsets();
  const player = usePlayer();
  const dl = useDownloads();
  const like = useLike();
  const toast = useToast();
  const qc = useQueryClient();

  const openActions = useCallback((song, context) => setState({ song, context, mode: 'menu' }), []);
  const close = () => setState(null);
  const value = useMemo(() => ({ openActions }), [openActions]);

  const song = state?.song;
  const liked = song && (player.queue.find((s) => s.id === song.id)?.liked ?? song.liked);
  const dlState = song ? dl.stateOf(song.id) : null;

  async function removeFromPlaylist() {
    try {
      await api(`/playlists/${state.context.playlistId}/songs/${song.id}`, { method: 'DELETE' });
      qc.invalidateQueries({ queryKey: ['playlist', state.context.playlistId] });
      qc.invalidateQueries({ queryKey: ['my-playlists'] });
      toast('Removed from playlist');
    } catch (e) { toast(e.message); }
    close();
  }

  return (
    <Ctx.Provider value={value}>
      {children}
      <Modal visible={Boolean(state)} transparent animationType="slide" onRequestClose={close} statusBarTranslucent>
        <Pressable style={styles.backdrop} onPress={close} accessibilityLabel="Close" />
        {song ? (
          <View style={[styles.sheet, { paddingBottom: insets.bottom + space(3) }]}>
            <View style={styles.grabber} />
            <View style={styles.head}>
              <Artwork uri={song.thumbUrl} size={48} />
              <View style={{ flex: 1 }}>
                <Text numberOfLines={1} style={{ color: colors.text, fontWeight: '700', fontSize: 16 }}>{song.songName}</Text>
                <Text numberOfLines={1} style={{ color: colors.muted }}>{song.artist?.name}</Text>
              </View>
            </View>
            {state.mode === 'playlists' ? <PlaylistPicker song={song} onDone={close} /> : (
              <ScrollView>
                <Action icon="play-forward-outline" label="Play next" onPress={() => { player.playNext(song); toast('Playing next'); close(); }} />
                <Action icon="list-outline" label="Add to queue" onPress={() => { player.addToQueue(song); toast('Added to queue'); close(); }} />
                <Action icon={liked ? 'heart' : 'heart-outline'} color={liked ? colors.accent : colors.text} label={liked ? 'Remove from Liked Songs' : 'Add to Liked Songs'}
                  onPress={() => { like.mutate({ id: song.id, liked: !liked }); toast(liked ? 'Removed from Liked Songs' : 'Added to Liked Songs'); close(); }} />
                <Action icon="add-circle-outline" label="Add to playlist" onPress={() => setState({ ...state, mode: 'playlists' })} />
                {state.context?.playlistId && state.context?.isOwner ? (
                  <Action icon="remove-circle-outline" label="Remove from this playlist" onPress={removeFromPlaylist} />
                ) : null}
                {dl.supported && song.allowDownload ? (
                  dlState === 'done'
                    ? <Action icon="trash-outline" label="Remove download" onPress={() => { dl.remove(song.id); toast('Download removed'); close(); }} />
                    : <Action icon="arrow-down-circle-outline" label={dlState ? 'Downloading…' : 'Download'} disabled={Boolean(dlState)} onPress={() => { dl.download(song); toast('Download started'); close(); }} />
                ) : null}
                {!song.allowDownload ? <Action icon="lock-closed-outline" label="Download not available for this song" disabled /> : null}
                <Action icon="person-outline" label="Go to artist" onPress={() => { close(); router.push(`/artist/${song.artist.id}`); }} />
                {song.album?.id ? <Action icon="disc-outline" label="Go to album" onPress={() => { close(); router.push(`/album/${song.album.id}`); }} /> : null}
              </ScrollView>
            )}
          </View>
        ) : null}
      </Modal>
    </Ctx.Provider>
  );
}

export const useSongActions = () => useContext(Ctx);

const styles = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: colors.overlay },
  sheet: { backgroundColor: colors.surface, borderTopLeftRadius: 20, borderTopRightRadius: 20, maxHeight: '80%', width: '100%', maxWidth: 640, alignSelf: 'center' },
  grabber: { alignSelf: 'center', width: 40, height: 4, borderRadius: 2, backgroundColor: colors.surface3, marginTop: space(2.5) },
  head: { flexDirection: 'row', alignItems: 'center', gap: space(3), padding: space(5), borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border, marginBottom: space(1) },
  action: { flexDirection: 'row', alignItems: 'center', gap: space(4), paddingHorizontal: space(5), paddingVertical: space(3.5) },
  actionText: { fontSize: 16 },
  input: { flex: 1, height: 44, borderRadius: radius.md, backgroundColor: colors.surface2, color: colors.text, paddingHorizontal: space(3), borderWidth: 1, borderColor: colors.border },
  createBtn: { height: 44, paddingHorizontal: space(4), borderRadius: radius.md, backgroundColor: colors.accent, justifyContent: 'center' },
});
