/** The live strip: what matters most just now, and the made-up race behind the demo. Pure. */
import type { LiveRace } from './link.ts';

export type Flag = { kind: 'yellow' | 'blue'; words: string; detail: string };
export type Race = {
  lap: number | null; fuelLaps: number | null; gapAhead: number | null;
  /** Seconds since each thing began: news is large, then settles. */
  pit: { inLaps: number | null; since: number } | null;
  damage: { repairSec: number | null; words: string; since: number } | null;
  flag: Flag | null;
};
export type Strip = { kind: 'calm' | 'pit' | 'damage' | 'flag'; grown: boolean };

export const PIT_NEWS_SEC = 8, DAMAGE_NEWS_SEC = 9;
/** A flag for as long as it is out, then fresh damage, then the pit window (large while it is news, small until the stop). */
export function strip(r: Race): Strip {
  if (r.flag) return { kind: 'flag', grown: true };
  if (r.damage && r.damage.since < DAMAGE_NEWS_SEC) return { kind: 'damage', grown: true };
  if (r.pit) return { kind: 'pit', grown: r.pit.since < PIT_NEWS_SEC };
  return { kind: 'calm', grown: false };
}
export const pitWords = (inLaps: number | null) => (inLaps === null ? 'Box soon' : inLaps <= 0 ? 'Box this lap' : `Box in ${inLaps} ${inLaps === 1 ? 'lap' : 'laps'}`);
export const damageWords = (repairSec: number | null) => (repairSec === null ? 'Damage' : `${Math.round(repairSec)} s to repair`);

/** When each piece of news first arrived. The PC says what is true, not since when. */
export type News = { pit: { from: number; now: boolean } | null; damage: { from: number; words: string; repairSec: number } | null };
export const NO_NEWS: News = { pit: null, damage: null };
export function hear(n: News, r: LiveRace | null, at: number): News {
  const pit = r?.pit, damage = r?.damage;
  // "This lap" is news of its own. A repair time that falls is the work being done, not new damage.
  const boxNow = pit?.inLaps != null && pit.inLaps <= 0, sec = damage?.repairSec ?? 0;
  const oldPit = n.pit && (n.pit.now || !boxNow) ? n.pit : null;
  const oldDamage = n.damage && damage && n.damage.words === damage.words && sec <= n.damage.repairSec + 1 ? n.damage : null;
  return {
    pit: pit ? oldPit ?? { from: at, now: boxNow } : null,
    damage: damage ? { from: oldDamage?.from ?? at, words: damage.words, repairSec: sec } : null,
  };
}
export const withNews = (r: LiveRace, n: News, now: number): Race => ({
  ...r,
  pit: r.pit && { ...r.pit, since: (now - (n.pit?.from ?? now)) / 1000 },
  damage: r.damage && { ...r.damage, since: (now - (n.damage?.from ?? now)) / 1000 },
});

export const SCENES = ['auto', 'calm', 'pit', 'yellow', 'blue', 'damage'] as const;
export type Scene = (typeof SCENES)[number];
export const SCENE_NAMES: Record<Scene, string> = { auto: 'Run through them all', calm: 'Nothing to report', pit: 'Pit window opens', yellow: 'Yellow flag', blue: 'Blue flag', damage: 'Damage' };
const YELLOW: Flag = { kind: 'yellow', words: 'Yellow flag', detail: 'Sector 2, no passing' };
const BLUE: Flag = { kind: 'blue', words: 'Blue flag', detail: 'Hypercar 7, 1.8 s behind' };

/** `t` seconds into the demo. Auto is a loop of 60 s; any other scene holds still at its first moment. */
export function demoRace(t: number, scene: Scene = 'auto'): Race {
  const s = scene === 'auto' ? t % 60 : -1;
  const during = (from: number, to: number) => s >= from && s < to;
  return {
    lap: 84 + Math.floor(t / 139), fuelLaps: Math.max(0.1, 3.4 - (t % 420) / 139), gapAhead: 3.8 + Math.sin(t / 9) * 0.4,
    pit: scene === 'pit' ? { inLaps: 2, since: 0 } : during(8, 34) ? { inLaps: 2, since: s - 8 } : null,
    flag: scene === 'yellow' || during(24, 31) ? YELLOW : scene === 'blue' || during(38, 44) ? BLUE : null,
    damage: scene === 'damage' ? { repairSec: 14, words: 'Front aero', since: 0 } : during(48, 60) ? { repairSec: 14, words: 'Front aero', since: s - 48 } : null,
  };
}
