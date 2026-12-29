/** One line about the PC, from my_pcs(). */
type State = { sim?: string; simRunning?: boolean; onTrack?: boolean; sessionType?: string; track?: string };
type Pc = { state: State | null; age_sec: number; online: boolean };
export type PcLine = { online: boolean; title: string; sub: string };

const SESSIONS: Record<string, string> = { practice: 'practice', qualify: 'qualifying', qualifying: 'qualifying', warmup: 'warm-up', race: 'race' };

export function pcLine(pcs: Pc[], agoText: (sec: number) => string): PcLine {
  const pc = pcs.find((p) => p.online) ?? [...pcs].sort((a, b) => a.age_sec - b.age_sec)[0];
  if (!pc) return { online: false, title: 'Link your PC', sub: 'Open Apex on Windows with this account' };
  if (!pc.online) return { online: false, title: 'PC offline', sub: `Last seen ${agoText(pc.age_sec)}` };
  const s = pc.state ?? {};
  const type = s.sessionType ? SESSIONS[s.sessionType.toLowerCase()] ?? s.sessionType.toLowerCase() : '';
  const where = s.simRunning ? [s.track, type].filter(Boolean).join(', ') : '';
  return {
    online: true,
    title: s.simRunning && s.onTrack ? "You're on track" : 'Apex is open on your PC',
    sub: where || (s.simRunning ? 'In the menus' : 'No sim running'),
  };
}
