import { Stack } from 'expo-router';
import { colors } from '@/theme';
export default function Layout() {
  return <Stack screenOptions={{ headerShown: false, animation: 'none', contentStyle: { backgroundColor: colors.bg } }} />;
}
