/**
 * The moving wallpaper: the design's circuit ribbon, with the dashed racing
 * line flowing along it and a car's light trail lapping it. It stops when the
 * screen is not focused, when the app is in the background, and for anyone who
 * has asked their phone for less motion.
 */
import { useIsFocused } from 'expo-router';
import { useEffect, useState } from 'react';
import { AppState, StyleSheet, View } from 'react-native';
import Animated, {
  cancelAnimation, Easing, useAnimatedProps, useReducedMotion, useSharedValue, withRepeat, withTiming,
} from 'react-native-reanimated';
import Svg, { Defs, LinearGradient, Path, Rect, Stop } from 'react-native-svg';
import { colors } from '@/theme';

const AnimatedPath = Animated.createAnimatedComponent(Path);
const D = 'M-40 720C60 640 40 520 150 480s210 40 250-60-60-150-170-150S60 210 90 110 250-20 440 20';
/** Approximate drawn length of D; the trail's gap must be at least this long. */
const LEN = 1600;
const DASH = 28; // one dash + one gap: moving by a multiple of it loops without a jump

function useAppActive() {
  const [active, setActive] = useState(AppState.currentState !== 'background');
  useEffect(() => {
    const sub = AppState.addEventListener('change', (s) => setActive(s === 'active'));
    return () => sub.remove();
  }, []);
  return active;
}

export function RacingLine({ dim = 1, fade = true }: { dim?: number; fade?: boolean }) {
  const reduced = useReducedMotion();
  const focused = useIsFocused();
  const active = useAppActive();
  const flow = useSharedValue(0);
  const lap = useSharedValue(0.35);
  const moving = focused && active && !reduced;

  useEffect(() => {
    if (!moving) return;
    flow.value = 0;
    lap.value = 0;
    flow.value = withRepeat(withTiming(1, { duration: 1400, easing: Easing.linear }), -1);
    lap.value = withRepeat(withTiming(1, { duration: 7000, easing: Easing.inOut(Easing.quad) }), -1);
    return () => { cancelAnimation(flow); cancelAnimation(lap); };
  }, [moving, flow, lap]);

  const line = useAnimatedProps(() => ({ strokeDashoffset: -flow.value * DASH }));
  const glow = useAnimatedProps(() => ({ strokeDashoffset: 160 - lap.value * (LEN + 160) }));
  const core = useAnimatedProps(() => ({ strokeDashoffset: 60 - lap.value * (LEN + 160) }));

  return (
    <View pointerEvents="none" style={[StyleSheet.absoluteFill, { opacity: dim }]} aria-hidden>
      <Svg width="100%" height="100%" viewBox="0 0 390 844" preserveAspectRatio="xMidYMid slice" fill="none">
        <Path d={D} stroke="#16234a" strokeWidth={54} />
        <AnimatedPath d={D} stroke="#3a5fae" strokeWidth={2} strokeDasharray="14 14" animatedProps={line} />
        <AnimatedPath d={D} stroke={colors.violet} strokeOpacity={0.45} strokeWidth={8} strokeLinecap="round"
          strokeDasharray={`160 ${LEN * 2}`} animatedProps={glow} />
        <AnimatedPath d={D} stroke={colors.cyan} strokeWidth={4} strokeLinecap="round"
          strokeDasharray={`60 ${LEN * 2}`} animatedProps={core} />
        {fade ? (
          <>
            <Defs>
              <LinearGradient id="rl-fade" x1="0" y1="0" x2="0" y2="1">
                <Stop offset="0" stopColor={colors.bg} stopOpacity="0.2" />
                <Stop offset="0.55" stopColor={colors.bg} stopOpacity="0.55" />
                <Stop offset="1" stopColor={colors.bg} stopOpacity="0.92" />
              </LinearGradient>
            </Defs>
            <Rect x="-400" y="0" width="1200" height="844" fill="url(#rl-fade)" />
          </>
        ) : null}
      </Svg>
    </View>
  );
}
