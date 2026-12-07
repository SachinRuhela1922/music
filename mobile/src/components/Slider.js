import { useRef, useState } from 'react';
import NativeSlider from '@react-native-community/slider';
import { colors } from '../theme';

/**
 * Native slider (smooth on iOS/Android/web). While the user drags, outside value updates are
 * ignored so the thumb never fights the finger; onChange fires during the drag, onCommit on release.
 */
export function Slider({ value, max = 1, onChange, onCommit, accessibilityLabel, style }) {
  const [sliding, setSliding] = useState(false);
  const last = useRef(value);
  if (!sliding) last.current = value;
  return (
    <NativeSlider
      style={[{ width: '100%', height: 36 }, style]}
      minimumValue={0}
      maximumValue={max > 0 ? max : 1}
      value={Math.min(last.current, max > 0 ? max : 1)}
      onSlidingStart={() => setSliding(true)}
      onValueChange={(v) => onChange?.(v)}
      onSlidingComplete={(v) => { setSliding(false); last.current = v; onCommit?.(v); }}
      minimumTrackTintColor={colors.text}
      maximumTrackTintColor={colors.surface3}
      thumbTintColor={colors.text}
      accessibilityLabel={accessibilityLabel}
    />
  );
}
