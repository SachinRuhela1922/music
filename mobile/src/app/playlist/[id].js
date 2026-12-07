import { useState } from 'react';
import { Alert, FlatList, Modal, Platform, Pressable, StyleSheet, Switch, Text, TextInput, View } from 'react-native';
import { useLocalSearchParams, router } from 'expo-router';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { api } from '../../services/api';
import { usePlaylist } from '../../hooks/queries';
import { useDownloads } from '../../downloads/DownloadsContext';
import { CollectionScreen } from '../../components/Collection';
import { Artwork } from '../../components/Artwork';
import { BackHeader, IconButton, useBottomPad } from '../../components/Layout';
import { EmptyState } from '../../components/States';
import { Button } from '../../components/ui';
import { useToast } from '../../components/Toast';
import { colors, radius, space, type } from '../../theme';
import { plural } from '../../utils/format';

function confirmAsync(title, message, action) {
  if (Platform.OS === 'web') return Promise.resolve(Boolean(globalThis.confirm?.(`${title}\n\n${message}`)));
  return new Promise((resolve) => Alert.alert(title, message, [
    { text: 'Cancel', style: 'cancel', onPress: () => resolve(false) },
    { text: action, style: 'destructive', onPress: () => resolve(true) },
  ]));
}

/** Reorder mode: move songs up/down, then save the new order in one request. */
function ReorderView({ playlist, songs, onDone }) {
  const [order, setOrder] = useState(songs);
  const qc = useQueryClient();
  const toast = useToast();
  const pad = useBottomPad();
  const save = useMutation({
    mutationFn: () => api(`/playlists/${playlist.id}/order`, { method: 'PUT', body: { songIds: order.map((s) => s.id) } }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['playlist', playlist.id] }); toast('Order saved'); onDone(); },
    onError: (e) => toast(e.message),
  });
  const move = (i, d) => setOrder((o) => {
    const j = i + d;
    if (j < 0 || j >= o.length) return o;
    const n = [...o];
    [n[i], n[j]] = [n[j], n[i]];
    return n;
  });
  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <BackHeader title="Reorder" right={<Pressable onPress={() => save.mutate()} disabled={save.isPending} hitSlop={8}><Text style={{ color: colors.accent, fontWeight: '800' }}>{save.isPending ? 'Saving…' : 'Done'}</Text></Pressable>} />
      <FlatList
        data={order}
        keyExtractor={(s) => String(s.id)}
        contentContainerStyle={{ paddingBottom: pad }}
        renderItem={({ item, index }) => (
          <View style={styles.reRow}>
            <Artwork uri={item.thumbUrl} size={44} />
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text numberOfLines={1} style={{ color: colors.text, fontWeight: '600' }}>{item.songName}</Text>
              <Text numberOfLines={1} style={{ color: colors.muted, fontSize: 12 }}>{item.artist?.name}</Text>
            </View>
            <IconButton name="chevron-up" disabled={index === 0} onPress={() => move(index, -1)} label={`Move ${item.songName} up`} />
            <IconButton name="chevron-down" disabled={index === order.length - 1} onPress={() => move(index, 1)} label={`Move ${item.songName} down`} />
          </View>
        )}
      />
    </View>
  );
}

function EditModal({ playlist, visible, onClose }) {
  const [name, setName] = useState(playlist.name);
  const [description, setDescription] = useState(playlist.description || '');
  const [isPublic, setPublic] = useState(playlist.isPublic);
  const qc = useQueryClient();
  const save = useMutation({
    mutationFn: () => api(`/playlists/${playlist.id}`, { method: 'PATCH', body: { name: name.trim(), description: description.trim(), isPublic } }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['playlist', playlist.id] }); qc.invalidateQueries({ queryKey: ['my-playlists'] }); onClose(); },
  });
  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <View style={styles.modalBg}>
        <View style={styles.modal}>
          <Text style={[type.title, { color: colors.text }]}>Edit playlist</Text>
          <TextInput value={name} onChangeText={setName} placeholder="Name" placeholderTextColor={colors.muted} style={styles.input} maxLength={100} />
          <TextInput value={description} onChangeText={setDescription} placeholder="Description (optional)" placeholderTextColor={colors.muted}
            style={[styles.input, { height: 80, paddingTop: space(3), textAlignVertical: 'top' }]} multiline maxLength={300} />
          <View style={{ flexDirection: 'row', alignItems: 'center' }}>
            <Text style={{ color: colors.text, fontWeight: '600', flex: 1 }}>Public</Text>
            <Switch value={isPublic} onValueChange={setPublic} trackColor={{ true: colors.accent }} />
          </View>
          {save.error ? <Text style={{ color: colors.danger }}>{save.error.message}</Text> : null}
          <View style={{ flexDirection: 'row', gap: space(3) }}>
            <Button title="Cancel" variant="secondary" onPress={onClose} style={{ flex: 1 }} />
            <Button title="Save" loading={save.isPending} disabled={!name.trim()} onPress={() => save.mutate()} style={{ flex: 1 }} />
          </View>
        </View>
      </View>
    </Modal>
  );
}

export default function PlaylistScreen() {
  const { id } = useLocalSearchParams();
  const { data, isLoading, error, refetch } = usePlaylist(id);
  const [mode, setMode] = useState(null); // null | edit | reorder
  const qc = useQueryClient();
  const toast = useToast();
  const dl = useDownloads();
  const p = data?.playlist;
  const songs = data?.songs ?? [];

  const remove = useMutation({
    mutationFn: () => api(`/playlists/${id}`, { method: 'DELETE' }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['my-playlists'] }); toast('Playlist deleted'); router.back(); },
    onError: (e) => toast(e.message),
  });

  if (mode === 'reorder' && p) return <ReorderView playlist={p} songs={songs} onDone={() => setMode(null)} />;

  const downloadable = songs.filter((s) => s.allowDownload);
  return (
    <>
      <CollectionScreen
        loading={isLoading} error={error} onRetry={refetch} songs={songs}
        image={p?.coverUrl} icon="list" kicker={p ? (p.isPublic ? 'Public playlist' : 'Private playlist') : ''} title={p?.name}
        subtitle={p && [p.description, `${p.owner?.name ? `${p.owner.name} · ` : ''}${plural(songs.length, 'song')}`].filter(Boolean).join('\n')}
        songContext={p ? { playlistId: p.id, isOwner: p.isOwner } : undefined}
        actions={<>
          {p?.isOwner ? <>
            <IconButton name="create-outline" size={24} label="Edit details" onPress={() => setMode('edit')} />
            <IconButton name="swap-vertical" size={24} label="Reorder songs" disabled={songs.length < 2} onPress={() => setMode('reorder')} />
            <IconButton name="trash-outline" size={24} label="Delete playlist" onPress={async () => {
              if (await confirmAsync('Delete playlist?', `“${p.name}” will be deleted. The songs stay in the catalogue.`, 'Delete')) remove.mutate();
            }} />
          </> : null}
          {dl.supported && downloadable.length ? (
            <IconButton name="arrow-down-circle-outline" size={26} label="Download playlist"
              onPress={() => { const r = dl.download(downloadable); toast(r.added ? `Downloading ${plural(r.added, 'song')}` : 'Already downloaded'); }} />
          ) : null}
        </>}
        empty={<EmptyState icon="list-outline" title="This playlist is empty" message={p?.isOwner ? 'Use “Add to playlist” from any song’s menu (⋮) to add songs.' : undefined} />}
      />
      {mode === 'edit' && p ? <EditModal playlist={p} visible onClose={() => setMode(null)} /> : null}
    </>
  );
}

const styles = StyleSheet.create({
  reRow: { flexDirection: 'row', alignItems: 'center', gap: space(3), paddingHorizontal: space(5), paddingVertical: space(2) },
  modalBg: { flex: 1, backgroundColor: colors.overlay, justifyContent: 'center', padding: space(6) },
  modal: { backgroundColor: colors.surface, borderRadius: radius.lg, padding: space(5), gap: space(4), width: '100%', maxWidth: 440, alignSelf: 'center' },
  input: { height: 48, borderRadius: radius.md, backgroundColor: colors.surface2, color: colors.text, paddingHorizontal: space(3), fontSize: 16, borderWidth: 1, borderColor: colors.border },
});
