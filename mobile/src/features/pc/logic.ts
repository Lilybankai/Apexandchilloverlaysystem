/** Wording and rules for what the PC is doing and what became of the things sent to it. No React here. */
import type { Command, Pc, PcState } from '../../lib/companion';

const DAY = 86400000;
const LIFE: Record<Command['kind'], number> = { setup_install: 14 * DAY, overlays: 120_000, pit_call: 600_000, message: 300_000 };

/** The status as of now: a command nobody picked up in time is expired, even before the server says so. */
export function effectiveStatus(c: Command, now: number): Command['status'] {
  if ((c.status === 'pending' || c.status === 'delivered') && now - Date.parse(c.created_at) > LIFE[c.kind]) return 'expired';
  return c.status;
}
export const isWaiting = (c: Command, now: number) => { const s = effectiveStatus(c, now); return s === 'pending' || s === 'delivered'; };

/** The PC answers with a sentence. Anything that reads like a code is not shown to a driver. */
export function reasonText(result: string | null | undefined, fallback: string): string {
  const r = (result ?? '').trim();
  return r.includes(' ') ? r : fallback;
}

export const simName = (s?: string) => ({ lmu: 'Le Mans Ultimate', iracing: 'iRacing', r3e: 'RaceRoom' } as Record<string, string>)[s ?? ''] ?? (s || '');
export const sessionName = (s?: string) => {
  const k = (s ?? '').toLowerCase();
  if (!k) return '';
  if (/quali/.test(k)) return 'Qualifying';
  if (/warm/.test(k)) return 'Warm-up';
  if (/prac|test/.test(k)) return 'Practice';
  if (/race/.test(k)) return 'Race';
  return k[0]!.toUpperCase() + k.slice(1);
};
export function doing(p: Pc): string {
  if (!p.online) return 'Apex is closed';
  if (!p.state.simRunning) return 'Apex is open, no sim running';
  return p.state.onTrack ? 'On track now' : 'In the sim, not on track';
}
/** Label and value pairs worth showing; blanks are left out, never filled in. */
export function facts(s: PcState): [string, string][] {
  const rows: [string, string | undefined][] = [
    ['Sim', simName(s.sim) + (s.sim && !s.simRunning ? ' (not running)' : '')],
    ...(s.simRunning ? [['Track', s.track], ['Car', s.car], ['Class', s.car ? undefined : s.carClass], ['Session', sessionName(s.sessionType)]] as [string, string | undefined][] : []),
    ['Apex version', s.appVersion ? `${s.appVersion}${s.channel === 'beta' && !/beta/.test(s.appVersion) ? ' beta' : ''}` : undefined],
  ];
  return rows.filter((r): r is [string, string] => !!r[1]);
}

/**
 * The overlays switch shows what the PC last said, never what was asked for.
 * An answer newer than the PC's last report counts as the PC speaking.
 */
export type Overlays = { on: boolean | null; waiting: boolean; note: string | null };
export function overlaysView(pc: Pc, commands: Command[], now: number, seenAt: number, me?: string | null): Overlays {
  const last = commands.find((c) => c.kind === 'overlays' && (!me || c.from_user === me));
  let on = pc.state.overlaysOn ?? null;
  if (!last) return { on, waiting: false, note: null };
  const status = effectiveStatus(last, now);
  const answered = last.answered_at ? Date.parse(last.answered_at) : 0;
  const recent = now - Math.max(answered, Date.parse(last.created_at)) < 5 * 60_000;
  if (status === 'done' && answered > seenAt) on = last.payload.on === true;
  if (status === 'pending' || status === 'delivered') return { on, waiting: true, note: last.payload.on ? 'Turning on. Waiting for your PC.' : 'Turning off. Waiting for your PC.' };
  if (recent && status === 'failed') return { on, waiting: false, note: reasonText(last.result, 'Your PC could not do that. Try again.') };
  if (recent && status === 'expired') return { on, waiting: false, note: 'Your PC did not answer. Try again.' };
  return { on, waiting: false, note: null };
}

export type Tone = 'good' | 'wait' | 'bad' | 'quiet';
const JOBS: Record<string, string> = { fuel: 'fuel', energy: 'energy', tyres: 'tyres', repair: 'repair', no_repair: 'no repair', swap: 'driver swap' };
/** One line in "Sent from this phone". */
export function sentLine(c: Command, now: number): { title: string; status: string; tone: Tone; reason: string | null } {
  const p = c.payload;
  const title = c.kind === 'setup_install' ? `Setup: ${String(p.name ?? 'Untitled setup')}`
    : c.kind === 'overlays' ? (p.on ? 'Overlays on' : 'Overlays off')
    : c.kind === 'pit_call' ? `Box ${Number(p.inLaps) ? `in ${Number(p.inLaps)} ${Number(p.inLaps) === 1 ? 'lap' : 'laps'}` : 'this lap'}${Array.isArray(p.jobs) && p.jobs.length ? `: ${p.jobs.map((j) => JOBS[String(j)] ?? String(j)).join(', ')}` : ''}`
    : String(p.text ?? 'Message');
  const s = effectiveStatus(c, now);
  const word: Record<Command['status'], [string, Tone]> = {
    pending: ['Waiting', 'wait'], delivered: [c.kind === 'pit_call' ? 'Shown to driver' : 'Reached the PC', 'wait'],
    done: [c.kind === 'setup_install' ? 'Installed' : c.kind === 'message' ? 'Shown' : 'Done', 'good'],
    confirmed: ['Confirmed', 'good'], declined: ['Declined', 'bad'], failed: ['Failed', 'bad'], expired: ['Not picked up', 'bad'], superseded: ['Replaced', 'quiet'],
  };
  const reason = s === 'failed' ? reasonText(c.result, 'Your PC could not do that.')
    : s === 'declined' ? reasonText(c.result, '') || null
    : s === 'expired' ? 'Apex was not open in time.'
    : s === 'pending' && c.kind === 'setup_install' ? 'Goes in the next time Apex is open.' : null;
  return { title, status: word[s][0], tone: word[s][1], reason };
}
