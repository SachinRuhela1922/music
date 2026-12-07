import { memo } from 'react';
import { View } from 'react-native';
import { Image } from 'expo-image';
import { Ionicons } from '@expo/vector-icons';
import { colors } from '../theme';

// Lazy-loaded, disk-cached artwork with a neutral placeholder.
export const Artwork = memo(function Artwork({ uri, size, radius = 6, round = false, style, icon = 'musical-note' }) {
  const r = round ? size / 2 : radius;
  return (
    <View style={[{ width: size, height: size, borderRadius: r, backgroundColor: colors.surface2, overflow: 'hidden', alignItems: 'center', justifyContent: 'center' }, style]}>
      {uri ? (
        <Image source={{ uri }} style={{ width: '100%', height: '100%' }} contentFit="cover" cachePolicy="memory-disk" transition={150} recyclingKey={uri} />
      ) : (
        <Ionicons name={icon} size={Math.max(16, size * 0.36)} color={colors.faint} />
      )}
    </View>
  );
});
