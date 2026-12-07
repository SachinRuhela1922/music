import { ActivityIndicator, Animated, StyleSheet, Text, View } from 'react-native';
import { useEffect, useRef } from 'react';
import { Ionicons } from '@expo/vector-icons';
import { Button } from './ui';
import { colors, radius, space, type } from '../theme';

export function Skeleton({ width, height, radius: r = radius.sm, style }) {
  const v = useRef(new Animated.Value(0.5)).current;
  useEffect(() => {
    const anim = Animated.loop(Animated.sequence([
      Animated.timing(v, { toValue: 1, duration: 700, useNativeDriver: true }),
      Animated.timing(v, { toValue: 0.5, duration: 700, useNativeDriver: true }),
    ]));
    anim.start();
    return () => anim.stop();
  }, [v]);
  return <Animated.View style={[{ width, height, borderRadius: r, backgroundColor: colors.surface2, opacity: v }, style]} />;
}

export function SongRowSkeleton() {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: space(3), paddingHorizontal: space(5), paddingVertical: space(2) }}>
      <Skeleton width={48} height={48} />
      <View style={{ flex: 1, gap: 6 }}><Skeleton width="60%" height={14} /><Skeleton width="35%" height={12} /></View>
    </View>
  );
}

export function CardRowSkeleton({ round }) {
  return (
    <View style={{ flexDirection: 'row', gap: space(3), paddingHorizontal: space(5) }}>
      {[0, 1, 2].map((i) => (
        <View key={i} style={{ gap: 8 }}>
          <Skeleton width={140} height={140} radius={round ? 70 : radius.md} />
          <Skeleton width={100} height={12} />
        </View>
      ))}
    </View>
  );
}

export function EmptyState({ icon = 'musical-notes-outline', title, message, action }) {
  return (
    <View style={styles.box}>
      <Ionicons name={icon} size={44} color={colors.faint} />
      <Text style={[type.title, { color: colors.text, textAlign: 'center' }]}>{title}</Text>
      {message ? <Text style={styles.msg}>{message}</Text> : null}
      {action}
    </View>
  );
}

export function ErrorState({ error, onRetry }) {
  const offline = error?.status === 0;
  return (
    <View style={styles.box}>
      <Ionicons name={offline ? 'cloud-offline-outline' : 'alert-circle-outline'} size={44} color={offline ? colors.muted : colors.danger} />
      <Text style={[type.title, { color: colors.text, textAlign: 'center' }]}>{offline ? 'You’re offline' : 'Something went wrong'}</Text>
      <Text style={styles.msg}>{offline ? 'Connect to the internet, or play your downloads from Library.' : error?.message}</Text>
      {onRetry ? <Button title="Try again" variant="secondary" onPress={onRetry} style={{ alignSelf: 'center', minWidth: 160 }} /> : null}
    </View>
  );
}

export function Loading() {
  return <View style={styles.box}><ActivityIndicator color={colors.accent} /></View>;
}

const styles = StyleSheet.create({
  box: { alignItems: 'center', justifyContent: 'center', gap: space(3), padding: space(10) },
  msg: { color: colors.muted, textAlign: 'center', lineHeight: 20, maxWidth: 320 },
});
