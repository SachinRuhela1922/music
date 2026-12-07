import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useMutation } from '@tanstack/react-query';
import { router } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useAuth } from '../../context/AuthContext';
import { useDownloads } from '../../downloads/DownloadsContext';
import { useBottomPad } from '../../components/Layout';
import { formatBytes, plural } from '../../utils/format';
import { api } from '../../services/api';
import { Banner, Button, TextField } from '../../components/ui';
import { fieldErrors } from '../../utils/errors';
import { colors, radius, space, type } from '../../theme';

const QUALITIES = [
  { value: 'auto', label: 'Auto' },
  { value: 'normal', label: 'Normal' },
  { value: 'high', label: 'High' },
];

function Section({ title, children }) {
  return (
    <View style={styles.section}>
      <Text style={styles.sectionTitle}>{title}</Text>
      <View style={{ gap: space(4) }}>{children}</View>
    </View>
  );
}

export default function SettingsScreen() {
  const { user, setUser, logout } = useAuth();
  const [name, setName] = useState(user.name);
  const [pw, setPw] = useState({ currentPassword: '', newPassword: '' });

  const updateProfile = useMutation({
    mutationFn: (body) => api('/auth/me', { method: 'PATCH', body }),
    onSuccess: (data) => setUser(data.user),
  });
  const changePassword = useMutation({
    mutationFn: () => api('/auth/change-password', { method: 'POST', body: pw }),
    onSuccess: () => setPw({ currentPassword: '', newPassword: '' }),
  });
  const pwErrs = fieldErrors(changePassword.error);
  const dl = useDownloads();
  const pad = useBottomPad({ inTabs: true });

  return (
    <SafeAreaView edges={['top']} style={{ flex: 1, backgroundColor: colors.bg }}>
      <ScrollView contentContainerStyle={[styles.container, { paddingBottom: pad + space(6) }]} keyboardShouldPersistTaps="handled">
        <Text style={[type.display, { color: colors.text }]}>Settings</Text>

        <Section title="Profile">
          <Text style={{ color: colors.muted }}>{user.email}</Text>
          <TextField label="Display name" value={name} onChangeText={setName} error={fieldErrors(updateProfile.error).name} />
          <Button title="Save name" variant="secondary" loading={updateProfile.isPending && updateProfile.variables?.name !== undefined}
            disabled={!name.trim() || name.trim() === user.name} onPress={() => updateProfile.mutate({ name: name.trim() })} />
        </Section>

        <Section title="Streaming quality">
          <View style={styles.segment} accessibilityRole="radiogroup">
            {QUALITIES.map((q) => {
              const active = user.preferences?.playbackQuality === q.value;
              return (
                <Pressable key={q.value} accessibilityRole="radio" accessibilityState={{ checked: active }}
                  onPress={() => !active && updateProfile.mutate({ preferences: { playbackQuality: q.value } })}
                  style={[styles.segmentItem, active && styles.segmentActive]}>
                  <Text style={{ color: active ? colors.onAccent : colors.text, fontWeight: '600' }}>{q.label}</Text>
                </Pressable>
              );
            })}
          </View>
          <Banner>{updateProfile.error && !updateProfile.error.details ? updateProfile.error.message : null}</Banner>
        </Section>

        <Section title="Downloads">
          <Pressable onPress={() => router.push('/downloads')} style={{ flexDirection: 'row', alignItems: 'center', gap: space(3) }} accessibilityRole="button">
            <Ionicons name="arrow-down-circle-outline" size={22} color={colors.text} />
            <Text style={{ color: colors.text, flex: 1 }}>
              {dl.supported ? `${plural(dl.list.length, 'song')} · ${formatBytes(dl.totalBytes)} used on this device` : 'Downloads are available in the mobile app'}
            </Text>
            <Ionicons name="chevron-forward" size={18} color={colors.muted} />
          </Pressable>
        </Section>

        <Section title="Change password">
          <TextField label="Current password" secureTextEntry value={pw.currentPassword} autoComplete="current-password"
            onChangeText={(v) => setPw((p) => ({ ...p, currentPassword: v }))} />
          <TextField label="New password" secureTextEntry value={pw.newPassword} autoComplete="new-password" error={pwErrs.newPassword}
            hint="At least 8 characters, with letters and numbers." onChangeText={(v) => setPw((p) => ({ ...p, newPassword: v }))} />
          <Banner>{changePassword.error && !changePassword.error.details ? changePassword.error.message : null}</Banner>
          <Banner tone="success">{changePassword.isSuccess ? 'Password updated. Other devices were signed out.' : null}</Banner>
          <Button title="Update password" variant="secondary" loading={changePassword.isPending}
            disabled={!pw.currentPassword || !pw.newPassword} onPress={() => changePassword.mutate()} />
        </Section>

        <Button title="Sign out" variant="secondary" onPress={logout} />
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { padding: space(5), gap: space(6), paddingBottom: space(12) },
  section: { backgroundColor: colors.surface, borderRadius: radius.lg, borderWidth: 1, borderColor: colors.border, padding: space(5), gap: space(4) },
  sectionTitle: { color: colors.text, fontSize: 17, fontWeight: '700' },
  segment: { flexDirection: 'row', backgroundColor: colors.surface2, borderRadius: radius.pill, padding: 4 },
  segmentItem: { flex: 1, alignItems: 'center', paddingVertical: space(2.5), borderRadius: radius.pill },
  segmentActive: { backgroundColor: colors.accent },
});
