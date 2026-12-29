/** Filtering, sorting and wording for community setups. No React here. */
import type { Command } from '../../lib/companion';
import { effectiveStatus, reasonText } from '../pc/logic.ts';

export type RawSetup = {
  id: string; name: string; notes: string | null; trackFolder: string | null; trackName: string | null; car: string | null; carClass: string | null; vehicleClass: string | null;
  sessionType: string | null; tags: string[] | null; bestLapMs: number | null; bestLapOnSetup: boolean | null; downloads: number; createdAt: string; ownerName: string;
  mine: boolean; downloaded: boolean; myStars: number | null; avgStars: number | null; ratingCount: number; ratersBestMs: number | null; ratersBestOnSetupMs: number | null; fingerprint: string | null;
};
/** track, cls and carName are cleaned up: uploads disagree on spelling, and some have no car at all. */
export type Setup = RawSetup & { tags: string[]; track: string; cls: string; carName: string; title: string };
export type Sort = 'rating' | 'newest' | 'used';
export type Filter = { track: string | null; cls: string | null; car: string | null; session: 'race' | 'quali' | null; tags: string[]; sort: Sort; q: string };
export const ALL: Filter = { track: null, cls: null, car: null, session: null, tags: [], sort: 'rating', q: '' };
export type Recent = { track: string; cls: string; car?: string };

const plain = (s: string | null | undefined) => (s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
const VENUES: [RegExp, string][] = [
  [/bahrain/, 'Bahrain'], [/le ?mans|sarthe/, 'Le Mans'], [/\bspa\b|francorchamps/, 'Spa'], [/monza/, 'Monza'], [/imola|enzo e dino/, 'Imola'],
  [/portim|algarve/, 'Portimão'], [/silverstone/, 'Silverstone'], [/americas|\bcota\b/, 'COTA'], [/daytona/, 'Daytona'], [/sebring/, 'Sebring'],
  [/long ?beach/, 'Long Beach'], [/road ?atlanta/, 'Road Atlanta'], [/watkins/, 'Watkins Glen'], [/barcelona|catalunya/, 'Barcelona'], [/paul ?ricard/, 'Paul Ricard'],
  [/fuji/, 'Fuji'], [/lusail|losail|qatar/, 'Lusail'], [/interlagos|carlos pace/, 'Interlagos'], [/laguna/, 'Laguna Seca'], [/indianapolis/, 'Indianapolis'],
];
/** "Autodromo Enzo e Dino Ferrari" is Imola to a driver. Layouts of one circuit share a name here. */
export function venue(name: string | null | undefined): string {
  const p = plain(name);
  return VENUES.find(([re]) => re.test(p))?.[1] ?? (name ?? '').trim();
}
const CLASSES: Record<string, string> = { HYPERCAR: 'Hypercar', LMP2_ELMS: 'LMP2 ELMS', LMP2: 'LMP2', LMP3: 'LMP3', GTE: 'GTE', GT3: 'LMGT3', LMGT3: 'LMGT3', INNOVATIVE: 'Innovative' };
const token = (s: string) => s.trim().toUpperCase().replace(/ /g, '_');
export function className(carClass: string | null | undefined, vehicleClass?: string | null): string {
  const direct = CLASSES[token(carClass ?? '')];
  if (direct) return direct;
  for (const t of (vehicleClass ?? '').split(/\s+/)) if (CLASSES[t.toUpperCase()]) return CLASSES[t.toUpperCase()]!;
  return (carClass ?? '').trim();
}
/** The car's own word in "BMW_M4_LMGT3 GT3 WEC2026". */
const carToken = (vehicleClass: string | null | undefined) =>
  (vehicleClass ?? '').split(/\s+/).find((t) => t && !CLASSES[t.toUpperCase()] && !/^(WEC|ELMS|LMU)\d*$/i.test(t)) ?? '';

/** Auto-named setups repeat the track: "Imola — GT3 — 8 19 2026" loses its first part. */
export function shortName(s: Pick<RawSetup, 'name' | 'trackName' | 'trackFolder'>): string {
  const full = (s.name ?? '').trim();
  const track = [s.trackName, s.trackFolder].map(plain).filter(Boolean);
  const parts = full.split(/\s+[—–]\s*|\s*[—–]\s+/).filter((p) => p.trim());
  if (parts.length > 1) {
    const kept = parts.filter((p) => !track.includes(plain(p)));
    if (kept.length) return kept.map((p) => p.trim()).join(', ');
  }
  return parts.join(', ') || 'Untitled setup';
}
export function clean(rows: RawSetup[]): Setup[] {
  const names = new Map<string, string>();
  for (const r of rows) { const t = carToken(r.vehicleClass); if (t && r.car?.trim()) names.set(t, r.car.trim()); }
  return rows.map((r) => {
    const t = carToken(r.vehicleClass);
    return {
      ...r, tags: r.tags ?? [], track: venue(r.trackName || r.trackFolder), cls: className(r.carClass, r.vehicleClass),
      carName: r.car?.trim() || names.get(t) || t.replace(/_/g, ' '), title: shortName(r),
    };
  });
}

export function matches(s: Setup, f: Filter): boolean {
  if (f.track && s.track !== f.track) return false;
  if (f.cls && s.cls !== f.cls) return false;
  if (f.car && s.carName !== f.car) return false;
  if (f.session && s.sessionType !== f.session) return false;
  if (!f.tags.every((t) => s.tags.includes(t))) return false;
  const words = plain(f.q).split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const hay = plain([s.name, s.notes, s.ownerName, s.trackName, s.track, s.carName, s.cls, ...s.tags].join(' '));
  return words.every((w) => hay.includes(w));
}
const newest = (a: Setup, b: Setup) => Date.parse(b.createdAt) - Date.parse(a.createdAt);
const SORTS: Record<Sort, (a: Setup, b: Setup) => number> = {
  rating: (a, b) => (b.ratingCount ? Number(b.avgStars) : -1) - (a.ratingCount ? Number(a.avgStars) : -1) || b.ratingCount - a.ratingCount || b.downloads - a.downloads || newest(a, b),
  newest,
  used: (a, b) => b.downloads - a.downloads || newest(a, b),
};
export const apply = (rows: Setup[], f: Filter) => rows.filter((s) => matches(s, f)).sort(SORTS[f.sort]);

/** Start from what I drove last, and widen until there is something to show. */
export function defaultFilter(rows: Setup[], r: Recent | null): Filter {
  if (!r) return ALL;
  const tries: Partial<Filter>[] = [
    ...(r.car ? [{ track: r.track, cls: r.cls, car: r.car }] : []),
    { track: r.track, cls: r.cls }, { track: r.track }, { cls: r.cls },
  ];
  for (const t of tries) {
    const f = { ...ALL, ...t };
    if (Object.values(t).every(Boolean) && rows.some((s) => matches(s, f))) return f;
  }
  return ALL;
}
export function filterLabel(f: Filter): string {
  const bits = [f.track, f.car ?? f.cls, f.session === 'race' ? 'race' : f.session === 'quali' ? 'qualifying' : null, ...f.tags.map((t) => t.toLowerCase()), f.q.trim() ? `"${f.q.trim()}"` : null].filter(Boolean);
  return bits.length ? bits.join(', ') : 'All setups';
}
export const isNarrow = (f: Filter) => !!(f.track || f.cls || f.car || f.session || f.tags.length || f.q.trim());
/** Values for one filter with how many setups each has, most first. */
export function options(rows: Setup[], pick: (s: Setup) => string | string[]): { value: string; n: number }[] {
  const m = new Map<string, number>();
  for (const s of rows) for (const v of [pick(s)].flat()) if (v) m.set(v, (m.get(v) ?? 0) + 1);
  return [...m].map(([value, n]) => ({ value, n })).sort((a, b) => b.n - a.n || a.value.localeCompare(b.value));
}

/** "Varga, race, kind on rears": only what the filter does not already say. */
export function describe(s: Setup, f: Filter, manyLayouts = false): string {
  return [
    s.mine ? 'You' : s.ownerName, !f.track ? s.track : manyLayouts ? s.trackName : null, !f.car ? s.carName || s.cls : null,
    s.sessionType === 'race' ? 'race' : s.sessionType === 'quali' ? 'qualifying' : null, ...s.tags.slice(0, 3).map((t) => t.toLowerCase()),
  ].filter(Boolean).join(', ');
}
export function ratingText(s: Setup, now: number): { big: string; small: string; fresh: boolean } {
  if (s.ratingCount && s.avgStars !== null) return { big: Number(s.avgStars).toFixed(1), small: `${s.ratingCount} ${s.ratingCount === 1 ? 'rating' : 'ratings'}`, fresh: false };
  const fresh = now - Date.parse(s.createdAt) < 14 * 86400000;
  return { big: fresh ? 'New' : '–', small: 'No ratings', fresh };
}

export type Install = { state: 'idle' | 'waiting' | 'done' | 'failed'; label: string; note: string | null };
/** The newest thing I sent about this setup decides the button. It never reads as finished until the PC says so. */
export function installState(commands: Command[], s: { id: string; downloaded: boolean }, now: number, online: boolean): Install {
  const last = commands.filter((c) => c.kind === 'setup_install' && c.payload.setupId === s.id).sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))[0];
  const status = last ? effectiveStatus(last, now) : null;
  if (status === 'pending' || status === 'delivered') return { state: 'waiting', label: 'Waiting for your PC', note: online ? 'Your PC will pick it up in a moment.' : 'It goes in the next time Apex is open.' };
  if (status === 'done') return { state: 'done', label: 'Installed', note: null };
  if (status === 'failed' || status === 'declined') return { state: 'failed', label: 'Try again', note: reasonText(last!.result, 'Your PC could not install it.') };
  if (status === 'expired') return { state: 'failed', label: 'Try again', note: 'Apex was not opened on your PC within 14 days.' };
  return { state: 'idle', label: s.downloaded ? 'Send again' : 'Send to PC', note: null };
}

/** Setups by other people, for what I drive, since I last looked. */
export function newOnes(rows: Setup[], recent: Recent | null, since: number): Setup[] {
  return rows.filter((s) => !s.mine && Date.parse(s.createdAt) > since && (!recent || (s.track === recent.track && s.cls === recent.cls)));
}
const WORDS = ['No', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten'];
export function summarise(rows: Setup[], recent: Recent | null, since: number): { title: string; sub: string; rating: number | null; newCount: number } | null {
  const fresh = newOnes(rows, recent, since);
  const pool = fresh.length ? fresh : rows.filter((s) => !s.mine && (!recent || (s.track === recent.track && s.cls === recent.cls)));
  if (!pool.length) return null;
  const n = pool.length;
  const where = recent ? `${recent.track} ` : '';
  const stars = pool.filter((s) => s.ratingCount && s.avgStars !== null).map((s) => Number(s.avgStars));
  return {
    title: `${WORDS[n] ?? n} ${fresh.length ? 'new ' : ''}${where}${n === 1 ? 'setup' : 'setups'}`,
    sub: recent ? `For ${recent.cls}, ready to send to your PC` : 'Ready to send to your PC',
    rating: stars.length ? Math.max(...stars) : null, newCount: fresh.length,
  };
}

/** My lap to go with a rating: same layout and class, and wet against wet. */
export type MyLap = { track: string; cls: string; ms: number; condition: string | null };
export function myLapFor(s: Setup, laps: MyLap[]): number | null {
  const wet = s.tags.includes('Wet');
  const ms = laps.filter((l) => plain(l.track) === plain(s.trackName) && l.cls === s.cls && (wet ? l.condition === 'wet' : (l.condition ?? 'dry') === 'dry')).map((l) => l.ms);
  return ms.length ? Math.min(...ms) : null;
}
