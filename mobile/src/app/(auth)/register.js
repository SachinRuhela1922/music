import { useState } from 'react';
import { Text } from 'react-native';
import { Link } from 'expo-router';
import { useAuth } from '../../context/AuthContext';
import { AuthScreen } from '../../components/AuthScreen';
import { Banner, Button, TextField } from '../../components/ui';
import { fieldErrors } from '../../utils/errors';
import { colors } from '../../theme';

export default function RegisterScreen() {
  const { register } = useAuth();
  const [form, setForm] = useState({ name: '', email: '', password: '' });
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(false);
  const errs = fieldErrors(error);
  const set = (k) => (v) => setForm((f) => ({ ...f, [k]: v }));

  async function submit() {
    setError(null);
    setLoading(true);
    try {
      await register(form.name.trim(), form.email.trim(), form.password);
    } catch (err) {
      setError(err);
      setLoading(false);
    }
  }

  return (
    <AuthScreen
      title="Create account"
      subtitle="Free, ad-free music."
      footer={
        <Text style={{ color: colors.muted }}>
          Already have an account? <Link href="/login" replace style={{ color: colors.accent, fontWeight: '700' }}>Sign in</Link>
        </Text>
      }
    >
      <TextField label="Name" value={form.name} onChangeText={set('name')} autoComplete="name" error={errs.name} />
      <TextField label="Email" value={form.email} onChangeText={set('email')} autoCapitalize="none" autoComplete="email"
        keyboardType="email-address" error={errs.email} />
      <TextField label="Password" value={form.password} onChangeText={set('password')} secureTextEntry autoComplete="new-password"
        textContentType="newPassword" error={errs.password} hint="At least 8 characters, with letters and numbers." />
      <Banner>{error && !error.details ? error.message : null}</Banner>
      <Button title="Create account" onPress={submit} loading={loading} disabled={!form.name || !form.email || !form.password} />
    </AuthScreen>
  );
}
