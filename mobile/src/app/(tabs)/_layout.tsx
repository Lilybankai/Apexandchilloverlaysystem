import { Tabs } from 'expo-router';
import { Pressable, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Icon, icons, Medium, Strong, tap } from '@/components/ui';
import { useBadges, type TabKey } from '@/lib/badges';
import { colors } from '@/theme';

const TABS: { name: TabKey; label: string; icon: string }[] = [
  { name: 'index', label: 'Home', icon: icons.home },
  { name: 'team', label: 'Team', icon: icons.team },
  { name: 'review', label: 'Review', icon: icons.review },
  { name: 'compete', label: 'Compete', icon: icons.compete },
  { name: 'setups', label: 'Setups', icon: icons.setups },
];

export default function TabsLayout() {
  const insets = useSafeAreaInsets();
  const badges = useBadges();
  return (
    <Tabs screenOptions={{ headerShown: false, sceneStyle: { backgroundColor: colors.bg } }}
      tabBar={({ state, navigateToTab }) => (
        <View accessibilityRole="tablist" style={{ flexDirection: 'row', height: 72 + insets.bottom, paddingBottom: insets.bottom, backgroundColor: colors.panel, borderTopWidth: 1, borderColor: colors.line }}>
          {TABS.map((t) => {
            const i = state.routes.findIndex((r) => r.name === t.name);
            const on = state.index === i;
            const c = on ? colors.cyan : colors.muted;
            const b = badges[t.name];
            return (
              <Pressable key={t.name} accessibilityRole="tab" accessibilityState={{ selected: on }} accessibilityLabel={b ? `${t.label}, ${b}` : t.label}
                onPress={() => { tap(); if (!on && i >= 0) navigateToTab(state.routes[i]!.key); }}
                style={{ flex: 1, alignItems: 'center', justifyContent: 'center', gap: 2 }}>
                <Icon d={t.icon} color={c} />
                <Medium size={13} color={c} maxFontSizeMultiplier={1.1}>{t.label}</Medium>
                {b ? <Strong size={12} numberOfLines={1} color={on ? colors.cyan : colors.text} maxFontSizeMultiplier={1.1}>{b}</Strong> : null}
              </Pressable>
            );
          })}
        </View>
      )}>
      {TABS.map((t) => <Tabs.Screen key={t.name} name={t.name} options={{ title: t.label }} />)}
    </Tabs>
  );
}
