import Svg, { Defs, G, LinearGradient, Path, Stop } from 'react-native-svg';
import { MARK, SWOOSH, WORD } from './logo-paths';

const Brand = ({ id }: { id: string }) => (
  <Defs>
    <LinearGradient id={id} x1="0" y1="0" x2="1" y2="0.85">
      <Stop offset="0" stopColor="#00C8EF" />
      <Stop offset="0.45" stopColor="#08B3F3" />
      <Stop offset="0.72" stopColor="#4975FA" />
      <Stop offset="1" stopColor="#8B2CF5" />
    </LinearGradient>
  </Defs>
);

/** The horizontal Apex AIO lockup. */
export function Logo({ height = 30 }: { height?: number }) {
  return (
    <Svg height={height} width={(height * 1195) / 302} viewBox="0 0 1195 302" accessibilityLabel="Apex AIO">
      <Brand id="lockup" />
      <G transform="translate(30 30) scale(0.55)"><Path d={MARK} fill="url(#lockup)" fillRule="evenodd" /></G>
      <G transform="translate(300 81)">
        <Path d={WORD} fill="#FFFFFF" fillRule="evenodd" />
        <Path d={SWOOSH} fill="url(#lockup)" fillRule="evenodd" />
      </G>
    </Svg>
  );
}

/** The mark alone. */
export function Mark({ size = 48 }: { size?: number }) {
  return (
    <Svg height={size} width={size} viewBox="0 0 525 525" accessibilityLabel="Apex AIO">
      <Brand id="mark" />
      <G transform="translate(30 45)"><Path d={MARK} fill="url(#mark)" fillRule="evenodd" /></G>
    </Svg>
  );
}
