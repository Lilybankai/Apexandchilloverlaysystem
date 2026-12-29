import type { ReactNode } from 'react';
import { TextInput, View } from 'react-native';
import { Button, Muted, Pill } from '@/components/ui';
import { colors, fonts, radius } from '@/theme';
import { ALL, apply, isNarrow, options, type Filter, type Setup } from './logic';
import { Sheet } from './Sheet';

function Group({ title, children }: { title: string; children: ReactNode }) {
  return <View style={{ marginTop: 20 }}><Muted accessibilityRole="header" style={{ marginBottom: 10 }}>{title}</Muted><View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>{children}</View></View>;
}
export function FilterSheet({ open, rows, f, onChange, onClose }: { open: boolean; rows: Setup[]; f: Filter; onChange: (f: Filter) => void; onClose: () => void }) {
  const n = apply(rows, f).length;
  const set = (p: Partial<Filter>) => onChange({ ...f, ...p });
  // Each list counts what is left under the other filters, and always keeps the one that is on.
  const list = (key: 'track' | 'cls' | 'car', pick: (s: Setup) => string, under: Partial<Filter>) => {
    const got = options(apply(rows, { ...f, ...under, [key]: null }), pick);
    const on = f[key];
    return on && !got.some((o) => o.value === on) ? [{ value: on, n: 0 }, ...got] : got;
  };
  const tags = options(apply(rows, { ...f, tags: [] }), (s) => s.tags);
  for (const t of f.tags) if (!tags.some((o) => o.value === t)) tags.unshift({ value: t, n: 0 });
  return (
    <Sheet open={open} title="Find a setup" onClose={onClose}
      footer={<View style={{ flexDirection: 'row', gap: 10 }}>
        <Button kind="outline" label="Clear" disabled={!isNarrow(f) && f.sort === 'rating'} onPress={() => onChange(ALL)} style={{ flex: 1 }} />
        <Button label={n ? `Show ${n} ${n === 1 ? 'setup' : 'setups'}` : 'No setups'} disabled={!n} onPress={onClose} style={{ flex: 2 }} />
      </View>}>
      <TextInput value={f.q} onChangeText={(q) => set({ q })} placeholder="Name, driver or car" placeholderTextColor={colors.faint} accessibilityLabel="Search setups"
        autoCorrect={false} autoCapitalize="none" returnKeyType="search" clearButtonMode="while-editing" maxFontSizeMultiplier={1.3}
        style={{ height: 50, marginTop: 4, paddingHorizontal: 14, borderRadius: radius.md, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.panel, color: colors.text, fontFamily: fonts.body, fontSize: 16 }} />
      <Group title="Sort by">
        {([['rating', 'Best rated'], ['newest', 'Newest'], ['used', 'Most used']] as const).map(([k, l]) => <Pill key={k} label={l} on={f.sort === k} onPress={() => set({ sort: k })} />)}
      </Group>
      <Group title="Track">
        {list('track', (s) => s.track, {}).map((o) => <Pill key={o.value} label={`${o.value} ${o.n}`} on={f.track === o.value} onPress={() => set({ track: f.track === o.value ? null : o.value })} />)}
      </Group>
      <Group title="Class">
        {list('cls', (s) => s.cls, { car: null }).map((o) => <Pill key={o.value} label={`${o.value} ${o.n}`} on={f.cls === o.value} onPress={() => set({ cls: f.cls === o.value ? null : o.value, car: null })} />)}
      </Group>
      <Group title="Car">
        {list('car', (s) => s.carName, {}).map((o) => <Pill key={o.value} label={`${o.value} ${o.n}`} on={f.car === o.value} onPress={() => set({ car: f.car === o.value ? null : o.value })} />)}
      </Group>
      <Group title="Session">
        {([['race', 'Race'], ['quali', 'Qualifying']] as const).map(([k, l]) => <Pill key={k} label={l} on={f.session === k} onPress={() => set({ session: f.session === k ? null : k })} />)}
      </Group>
      {tags.length ? <Group title="What it is like">
        {tags.map((o) => <Pill key={o.value} label={o.value} on={f.tags.includes(o.value)} onPress={() => set({ tags: f.tags.includes(o.value) ? f.tags.filter((t) => t !== o.value) : [...f.tags, o.value] })} />)}
      </Group> : null}
    </Sheet>
  );
}
