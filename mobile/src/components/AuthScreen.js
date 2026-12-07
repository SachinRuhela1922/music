import { KeyboardAvoidingView, Platform, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { colors, radius, space, type } from '../theme';

export function AuthScreen({ title, subtitle, children, footer }) {
  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.bg }}>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView contentContainerStyle={styles.container} keyboardShouldPersistTaps="handled">
          <View style={styles.logo}><Ionicons name="musical-notes" size={28} color={colors.onAccent} /></View>
          <Text style={[type.display, styles.title]}>{title}</Text>
          {subtitle ? <Text style={styles.subtitle}>{subtitle}</Text> : null}
          <View style={{ gap: space(4), marginTop: space(8) }}>{children}</View>
          {footer ? <View style={{ marginTop: space(6), alignItems: 'center' }}>{footer}</View> : null}
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flexGrow: 1, justifyContent: 'center', padding: space(6), width: '100%', maxWidth: 440, alignSelf: 'center' },
  logo: { width: 56, height: 56, borderRadius: radius.lg, backgroundColor: colors.accent, alignItems: 'center', justifyContent: 'center', marginBottom: space(6) },
  title: { color: colors.text },
  subtitle: { color: colors.muted, marginTop: space(2), fontSize: 15 },
});
