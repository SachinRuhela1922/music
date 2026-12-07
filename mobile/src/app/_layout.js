import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';
import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { AuthProvider, useAuth } from '../context/AuthContext';
import { Button } from '../components/ui';
import { colors, space, type } from '../theme';
import { PlayerProvider } from '../player/PlayerContext';
import { MiniPlayer } from '../player/MiniPlayer';
import { DownloadsProvider } from '../downloads/DownloadsContext';
import { SongActionsProvider } from '../components/SongActions';
import { ToastProvider } from '../components/Toast';
import { UpdateBanner } from '../components/UpdateBanner';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: { staleTime: 60_000, retry: (n, err) => (err?.status === 0 || err?.status >= 500) && n < 2 },
  },
});

function RootNavigator() {
  const { status, retry } = useAuth();

  if (status === 'loading') {
    return <View style={styles.center}><ActivityIndicator color={colors.accent} size="large" /></View>;
  }
  if (status === 'unreachable') {
    return (
      <View style={[styles.center, { gap: space(4), padding: space(8) }]}>
        <Text style={[type.title, { color: colors.text }]}>Can’t reach the server</Text>
        <Text style={{ color: colors.muted, textAlign: 'center' }}>Check your internet connection and try again.</Text>
        <Button title="Try again" onPress={retry} style={{ alignSelf: 'stretch' }} />
      </View>
    );
  }

  const signedIn = status === 'authenticated';
  const stack = (
    <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.bg }, animation: 'slide_from_right' }}>
      <Stack.Protected guard={signedIn}>
        <Stack.Screen name="(tabs)" options={{ animation: 'fade' }} />
        <Stack.Screen name="player" options={{ presentation: 'fullScreenModal', animation: 'slide_from_bottom' }} />
        <Stack.Screen name="album/[id]" />
        <Stack.Screen name="artist/[id]" />
        <Stack.Screen name="playlist/[id]" />
        <Stack.Screen name="genre/[name]" />
        <Stack.Screen name="liked" />
        <Stack.Screen name="recent" />
        <Stack.Screen name="downloads" />
      </Stack.Protected>
      <Stack.Protected guard={!signedIn}>
        <Stack.Screen name="(auth)" />
      </Stack.Protected>
    </Stack>
  );
  if (!signedIn) return stack;
  // Player + downloads live above navigation so playback survives screen changes.
  return (
    <DownloadsProvider>
      <PlayerProvider>
        <ToastProvider>
          <SongActionsProvider>
            {stack}
            <MiniPlayer />
          </SongActionsProvider>
        </ToastProvider>
      </PlayerProvider>
    </DownloadsProvider>
  );
}

export default function RootLayout() {
  return (
    <SafeAreaProvider>
      <QueryClientProvider client={queryClient}>
        <AuthProvider>
          <StatusBar style="light" />
          <RootNavigator />
          <UpdateBanner />
        </AuthProvider>
      </QueryClientProvider>
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.bg },
});
