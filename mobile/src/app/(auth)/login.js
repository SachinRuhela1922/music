import { useRef, useState } from 'react';
import { Text } from 'react-native';
import { Link } from 'expo-router';
import { useAuth } from '../../context/AuthContext';
import { AuthScreen } from '../../components/AuthScreen';
import { Banner, Button, TextField } from '../../components/ui';
import { colors } from '../../theme';

export default function LoginScreen() {
  const { login } = useAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(false);
  const passwordRef = useRef(null);

  async function submit() {
    setError(null);
    setLoading(true);
    try {
      await login(email.trim(), password);
    } catch (err) {
      setError(err.message);
      setLoading(false);
    }
  }

  return (
    <AuthScreen
      title="Welcome back"
      subtitle="Sign in to keep listening."
      footer={
        <Text style={{ color: colors.muted }}>
          New here? <Link href="/register" replace style={{ color: colors.accent, fontWeight: '700' }}>Create an account</Link>
        </Text>
      }
    >
      <TextField label="Email" value={email} onChangeText={setEmail} autoCapitalize="none" autoComplete="email"
        keyboardType="email-address" textContentType="username" returnKeyType="next"
        onSubmitEditing={() => passwordRef.current?.focus()} />
      <TextField ref={passwordRef} label="Password" value={password} onChangeText={setPassword} secureTextEntry
        autoComplete="current-password" textContentType="password" returnKeyType="go" onSubmitEditing={submit} />
      <Banner>{error}</Banner>
      <Button title="Sign in" onPress={submit} loading={loading} disabled={!email || !password} />
    </AuthScreen>
  );
}
