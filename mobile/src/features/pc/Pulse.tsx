import { useEffect } from 'react';
import { View } from 'react-native';
import Animated, { cancelAnimation, Easing, useAnimatedStyle, useReducedMotion, useSharedValue, withRepeat, withTiming } from 'react-native-reanimated';
import { LiveDot } from '@/components/ui';
import { colors } from '@/theme';

/** A dot with a slow ring going out from it while the PC is open. Still for reduced motion, or when off screen. */
export function Pulse({ on, moving = true, color = colors.green }: { on: boolean; moving?: boolean; color?: string }) {
  const still = useReducedMotion();
  const run = on && moving && !still;
  const t = useSharedValue(0);
  useEffect(() => {
    t.value = 0;
    if (run) t.value = withRepeat(withTiming(1, { duration: 2200, easing: Easing.out(Easing.quad) }), -1, false);
    return () => cancelAnimation(t);
  }, [run, t]);
  const ring = useAnimatedStyle(() => ({ opacity: 0.6 * (1 - t.value), transform: [{ scale: 1 + 1.9 * t.value }] }));
  return (
    <View style={{ width: 12, height: 12, alignItems: 'center', justifyContent: 'center' }}>
      {run ? <Animated.View style={[{ position: 'absolute', width: 12, height: 12, borderRadius: 6, borderWidth: 1.5, borderColor: color }, ring]} /> : null}
      <LiveDot size={12} color={on ? color : colors.faint} />
    </View>
  );
}
