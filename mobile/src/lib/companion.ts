/** Client side of docs/CONTRACT.md: PC presence, commands and alert settings. */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { DEMO_USER } from './auth';
import { rpc, source } from './data';

export type PcState = { appVersion?: string; channel?: string; sim?: string; simRunning?: boolean; onTrack?: boolean; sessionType?: string; track?: string; car?: string; carClass?: string; overlaysOn?: boolean };
export type Pc = { pc_id: string; state: PcState; age_sec: number; online: boolean };
export type PitJob = 'fuel' | 'energy' | 'tyres' | 'repair' | 'no_repair' | 'swap';
export type CommandInput =
  | { kind: 'setup_install'; payload: { setupId: string; name: string }; to?: null }
  | { kind: 'overlays'; payload: { on: boolean }; to?: null }
  | { kind: 'pit_call'; payload: { inLaps: number; jobs: PitJob[]; note?: string }; to?: string | null }
  | { kind: 'message'; payload: { text: string }; to?: string | null };
export type CommandStatus = 'pending' | 'delivered' | 'done' | 'failed' | 'confirmed' | 'declined' | 'expired' | 'superseded';
export type Command = {
  id: string; kind: CommandInput['kind']; payload: Record<string, unknown>; status: CommandStatus; result: string | null;
  to_user: string; from_user: string; to_name: string; from_name: string; created_at: string; answered_at: string | null;
};
type Reply<T> = { ok: true } & T | { ok: false; reason: string };
const REASONS: Record<string, string> = {
  not_teammate: 'You can only send that to someone in your team.',
  rate_limited: 'That is a lot of messages. Wait a moment and try again.',
  not_taking: 'They are not taking messages from you.',
  not_entitled: 'Your Apex membership is not active.',
};
export function unwrap<T>(r: Reply<T>): T {
  if (!r.ok) throw new Error(REASONS[r.reason] ?? 'Apex could not do that. Try again.');
  return r;
}

const demoCommands: Command[] = [];

/** Is Apex open on the PC, and what is it doing? Polled while a screen that shows it is open. */
export function useMyPcs() {
  return useQuery({
    queryKey: ['pcs'], refetchInterval: 15_000, staleTime: 10_000,
    queryFn: () => source<Pc[]>({
      demo: () => [{ pc_id: 'demo-pc', online: true, age_sec: 4, state: { appVersion: '1.3.35', channel: 'stable', sim: 'lmu', simRunning: true, onTrack: false, sessionType: 'practice', track: 'Bahrain (WEC)', car: 'BMW M4 LMGT3', carClass: 'LMGT3', overlaysOn: true } }],
      live: async () => unwrap(await rpc<Reply<{ pcs: Pc[] }>>('my_pcs')).pcs,
    }),
  });
}
export function useCommands(fast = false) {
  return useQuery({
    queryKey: ['commands'], refetchInterval: fast ? 3_000 : 15_000, staleTime: 2_000,
    queryFn: () => source<Command[]>({
      demo: () => demoCommands.map((c) => ({ ...c })),
      live: async () => unwrap(await rpc<Reply<{ commands: Command[] }>>('companion_commands', { p_limit: 30 })).commands,
    }),
  });
}
export function uuid() {
  const b = Array.from({ length: 16 }, () => Math.floor(Math.random() * 256));
  b[6] = (b[6]! & 15) | 64; b[8] = (b[8]! & 63) | 128;
  const h = b.map((x) => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}
export function useSendCommand() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (c: CommandInput) => source<{ id: string }>({
      demo: () => {
        const id = uuid();
        const row: Command = { id, kind: c.kind, payload: c.payload, status: 'pending', result: null, to_user: c.to ?? DEMO_USER, from_user: DEMO_USER, to_name: c.to ? 'Teammate' : 'You', from_name: 'You', created_at: new Date().toISOString(), answered_at: null };
        demoCommands.unshift(row);
        setTimeout(() => { row.status = c.kind === 'pit_call' ? 'confirmed' : 'done'; row.answered_at = new Date().toISOString(); void qc.invalidateQueries({ queryKey: ['commands'] }); }, 1800);
        return { id };
      },
      live: async () => unwrap(await rpc<Reply<{ id: string }>>('companion_send', { p_kind: c.kind, p_payload: c.payload, p_to: c.to ?? null, p_client_id: uuid() })),
    }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['commands'] }),
  });
}
export function useAnswerCommand() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (a: { id: string; status: 'confirmed' | 'declined' }) => source<unknown>({
      demo: () => { const r = demoCommands.find((c) => c.id === a.id); if (r) r.status = a.status; return null; },
      live: async () => unwrap(await rpc<Reply<object>>('pc_command_ack', { p_id: a.id, p_status: a.status, p_result: '' })),
    }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['commands'] }),
  });
}

export const ALERT_KEYS = ['next_up', 'pit_window', 'fuel_off', 'damage_rain', 'result_ready', 'lap_beaten', 'new_setup', 'race_soon', 'calls', 'plan'] as const;
export type AlertKey = (typeof ALERT_KEYS)[number];
export type Role = 'driver' | 'engineer' | 'quiet' | 'custom';
export type Prefs = { role: Role; alerts: Record<AlertKey, boolean> };
const preset = (bits: number[]) => Object.fromEntries(ALERT_KEYS.map((k, i) => [k, !!bits[i]])) as Record<AlertKey, boolean>;
export const PRESETS: Record<Exclude<Role, 'custom'>, Record<AlertKey, boolean>> = {
  driver: preset([1, 1, 0, 1, 1, 1, 1, 1, 1, 1]), engineer: preset([1, 1, 1, 1, 0, 0, 0, 1, 1, 1]), quiet: preset([1, 0, 0, 0, 0, 0, 0, 1, 1, 0]),
};
