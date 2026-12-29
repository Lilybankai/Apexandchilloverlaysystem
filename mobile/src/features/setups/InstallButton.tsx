import type { StyleProp, ViewStyle } from 'react-native';
import { View } from 'react-native';
import { Button, Icon, Muted, Strong } from '@/components/ui';
import { useSendCommand } from '@/lib/companion';
import { ApiError, errorText } from '@/lib/data';
import { colors, radius } from '@/theme';
import type { Install, Setup } from './logic';

export function useInstall(setup: Setup, install: Install, off: boolean) {
  const send = useSendCommand();
  return {
    install, off, busy: send.isPending,
    error: send.isError ? (send.error instanceof ApiError && send.error.kind === 'not_deployed' ? 'Sending to your PC is not switched on yet.' : errorText(send.error)) : null,
    go: () => send.mutate({ kind: 'setup_install', payload: { setupId: setup.id, name: setup.name || setup.title } }),
  };
}
type Props = { it: ReturnType<typeof useInstall>; name: string; style?: StyleProp<ViewStyle> };

/** Two of the four states are not buttons: nothing to press while the PC has it, or once it is in. */
export function InstallButton({ it, name, style }: Props) {
  const { state, label } = it.install;
  if (!it.busy && (state === 'waiting' || state === 'done')) {
    const c = state === 'done' ? colors.green : colors.amber;
    return (
      <View accessible accessibilityLiveRegion="polite" accessibilityLabel={`${name}: ${label}`}
        style={[{ minWidth: 136, minHeight: 48, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, paddingHorizontal: 12, borderRadius: radius.sm, borderWidth: 1, borderStyle: state === 'done' ? 'solid' : 'dashed', borderColor: c }, style]}>
        {state === 'done' ? <Icon d="m5 12 5 5 9-10" size={16} color={c} width={2.5} /> : null}
        <Strong size={state === 'done' ? 16 : 15} color={c}>{label}</Strong>
      </View>
    );
  }
  return <Button label={label} kind={state === 'failed' || label === 'Send again' ? 'outline' : 'primary'} busy={it.busy} disabled={it.off} onPress={it.go} style={[{ minWidth: 136 }, style]} />;
}
export function InstallNote({ it, always = false }: { it: Props['it']; always?: boolean }) {
  const text = it.error ?? (it.install.state === 'failed' || always ? it.install.note : null);
  if (!text) return null;
  return <Muted size={14} accessibilityLiveRegion="polite" color={it.error || it.install.state === 'failed' ? colors.red : colors.muted} style={{ marginTop: 8 }}>{text}</Muted>;
}
