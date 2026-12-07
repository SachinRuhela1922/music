import { forwardRef, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { colors, radius, space, type } from '../theme';

export function Button({ title, onPress, loading, disabled, variant = 'primary', style }) {
  const isDisabled = disabled || loading;
  const primary = variant === 'primary';
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: isDisabled, busy: loading }}
      onPress={onPress}
      disabled={isDisabled}
      style={({ pressed }) => [
        styles.button,
        primary ? styles.primary : styles.secondary,
        pressed && (primary ? { backgroundColor: colors.accentPressed } : { opacity: 0.8 }),
        isDisabled && { opacity: 0.5 },
        style,
      ]}
    >
      {loading ? (
        <ActivityIndicator color={primary ? colors.onAccent : colors.text} />
      ) : (
        <Text style={[styles.buttonText, { color: primary ? colors.onAccent : colors.text }]}>{title}</Text>
      )}
    </Pressable>
  );
}

export const TextField = forwardRef(function TextField({ label, error, hint, style, ...props }, ref) {
  const [focused, setFocused] = useState(false);
  return (
    <View style={[{ gap: space(1.5) }, style]}>
      {label ? <Text style={styles.label}>{label}</Text> : null}
      <TextInput
        ref={ref}
        placeholderTextColor={colors.muted}
        selectionColor={colors.accent}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        style={[styles.input, focused && { borderColor: colors.accent }, error && { borderColor: colors.danger }]}
        accessibilityLabel={label}
        {...props}
      />
      {error ? <Text style={styles.error}>{error}</Text> : hint ? <Text style={styles.hint}>{hint}</Text> : null}
    </View>
  );
});

export function Banner({ children, tone = 'danger' }) {
  if (!children) return null;
  const c = tone === 'danger' ? colors.danger : colors.success;
  return (
    <View accessibilityRole="alert" style={[styles.banner, { backgroundColor: `${c}22` }]}>
      <Text style={{ color: c, ...type.small }}>{children}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  button: { height: 50, borderRadius: radius.pill, alignItems: 'center', justifyContent: 'center', paddingHorizontal: space(6) },
  primary: { backgroundColor: colors.accent },
  secondary: { backgroundColor: colors.surface2, borderWidth: 1, borderColor: colors.border },
  buttonText: { fontSize: 16, fontWeight: '700' },
  label: { color: colors.text, fontSize: 14, fontWeight: '600' },
  input: {
    height: 50, borderRadius: radius.md, borderWidth: 1, borderColor: colors.border,
    backgroundColor: colors.surface2, color: colors.text, paddingHorizontal: space(4), fontSize: 16,
  },
  error: { color: colors.danger, ...type.small },
  hint: { color: colors.muted, ...type.small },
  banner: { borderRadius: radius.sm, paddingHorizontal: space(3), paddingVertical: space(2.5) },
});
