import { useState } from 'react';
import { KeyboardAvoidingView, Modal, Platform, StyleSheet, Switch, Text, TextInput, View } from 'react-native';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { api } from '../services/api';
import { Button } from './ui';
import { useToast } from './Toast';
import { colors, radius, space, type } from '../theme';

export function CreatePlaylistModal({ visible, onClose, onCreated }) {
  const [name, setName] = useState('');
  const [isPublic, setPublic] = useState(false);
  const qc = useQueryClient();
  const toast = useToast();
  const create = useMutation({
    mutationFn: () => api('/playlists', { method: 'POST', body: { name: name.trim(), isPublic } }),
    onSuccess: (d) => {
      qc.invalidateQueries({ queryKey: ['my-playlists'] });
      toast('Playlist created');
      setName('');
      onClose();
      onCreated?.(d.playlist);
    },
  });
  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={styles.modalBg}>
        <View style={styles.modal}>
          <Text style={[type.title, { color: colors.text }]}>New playlist</Text>
          <TextInput autoFocus value={name} onChangeText={setName} placeholder="Playlist name" placeholderTextColor={colors.muted} maxLength={100}
            style={styles.input} onSubmitEditing={() => name.trim() && create.mutate()} returnKeyType="done" />
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
            <View style={{ flex: 1 }}>
              <Text style={{ color: colors.text, fontWeight: '600' }}>Public</Text>
              <Text style={{ color: colors.muted, fontSize: 12 }}>Anyone can find and listen to it</Text>
            </View>
            <Switch value={isPublic} onValueChange={setPublic} trackColor={{ true: colors.accent }} />
          </View>
          {create.error ? <Text style={{ color: colors.danger }}>{create.error.message}</Text> : null}
          <View style={{ flexDirection: 'row', gap: space(3) }}>
            <Button title="Cancel" variant="secondary" onPress={onClose} style={{ flex: 1 }} />
            <Button title="Create" loading={create.isPending} disabled={!name.trim()} onPress={() => create.mutate()} style={{ flex: 1 }} />
          </View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  modalBg: { flex: 1, backgroundColor: colors.overlay, justifyContent: 'center', padding: space(6) },
  modal: { backgroundColor: colors.surface, borderRadius: radius.lg, padding: space(5), gap: space(4), width: '100%', maxWidth: 440, alignSelf: 'center' },
  input: { height: 48, borderRadius: radius.md, backgroundColor: colors.surface2, color: colors.text, paddingHorizontal: space(3), fontSize: 16, borderWidth: 1, borderColor: colors.border },
});
