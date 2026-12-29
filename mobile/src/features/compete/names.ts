/** Names as a person says them. Pure: shared by the screens, the demo and the tests. */
export type Sim = 'lmu' | 'iracing' | 'r3e';
export const SIMS: { key: Sim; label: string }[] = [
  { key: 'lmu', label: 'LMU' }, { key: 'iracing', label: 'iRacing' }, { key: 'r3e', label: 'RaceRoom' },
];
export type Condition = 'dry' | 'damp' | 'wet';
export const CONDITIONS: Condition[] = ['dry', 'damp', 'wet'];
export const conditionLabel = (c: string) => (c ? c[0]!.toUpperCase() + c.slice(1) : 'Dry');

const LMU_CLASS: Record<string, string> = { HYPERCAR: 'Hypercar', GT3: 'LMGT3', GTE: 'LMGTE', LMP2_ELMS: 'LMP2 ELMS', INNOVATIVE: 'Garage 56' };
export const classLabel = (cls: string, sim: string = 'lmu') => (sim === 'lmu' ? LMU_CLASS[cls] ?? cls : cls.replace(/ CLASS$/, ''));

/** Some track names reached the database as UTF-8 read as Latin-1 ("NÃ¼rburgring"). */
export function mend(s: string): string {
  if (!/[ÃÂ]/.test(s) || [...s].some((c) => c.charCodeAt(0) > 255)) return s;
  try { return decodeURIComponent([...s].map((c) => `%${c.charCodeAt(0).toString(16).padStart(2, '0')}`).join('')); } catch { return s; }
}

const VENUES: [RegExp, string][] = [
  [/sarthe|le mans|heures du mans/i, 'Le Mans'], [/monza/i, 'Monza'], [/\bspa\b|francorchamps/i, 'Spa'], [/bahrain/i, 'Bahrain'],
  [/imola|enzo e dino/i, 'Imola'], [/algarve|portim/i, 'Portimão'], [/carlos pace|interlagos|s[aã]o paulo/i, 'Interlagos'],
  [/americas|\bcota\b/i, 'COTA'], [/lusail|qatar/i, 'Lusail'], [/fuji/i, 'Fuji'], [/sebring/i, 'Sebring'], [/silverstone/i, 'Silverstone'],
  [/ricard/i, 'Paul Ricard'], [/laguna seca/i, 'Laguna Seca'], [/watkins glen/i, 'Watkins Glen'], [/daytona/i, 'Daytona'],
  [/indianapolis|brickyard/i, 'Indianapolis'], [/road atlanta/i, 'Road Atlanta'], [/barcelona|catalunya/i, 'Barcelona'], [/long beach/i, 'Long Beach'],
  [/hockenheim/i, 'Hockenheim'], [/nordschleife touristen/i, 'Nordschleife'], [/n[uü]rburgring/i, 'Nürburgring'], [/panorama/i, 'Bathurst'], [/motegi/i, 'Motegi'],
];
/** The LMU circuits a daily or league race can be at, for the "what I run" list. */
export const LMU_VENUES = VENUES.slice(0, 20).map((v) => v[1]).sort((a, b) => a.localeCompare(b));

const strip = (s: string) => s
  .replace(/\b(international|motor(sports?)?|racing|raceway|speedway|circuit|park|course|de|autodromo|autódromo|arena|centre|center)\b/gi, ' ').replace(/\s+/g, ' ').trim();
/** The place, without the layout: "6 Hours of Portimao" and "Algarve (ELMS)" are both Portimão. */
export function venue(raw: string | null | undefined): string {
  const name = mend(String(raw ?? '')).trim();
  const known = VENUES.find(([re]) => re.test(name));
  if (known) return known[1];
  const head = name.split(' - ')[0]!;
  return strip(head) || head;
}
/** The place and, where it is not the usual one, the layout: "COTA National", "Bahrain Outer". */
export function shortTrack(raw: string | null | undefined): string {
  const name = mend(String(raw ?? '')).trim();
  if (!name) return 'Track to be confirmed';
  const v = venue(name);
  const parts = name.split(' - ').slice(1).filter((p) => !/^(grand prix|gp|full course|modern|road course)$/i.test(p.trim()) && !new RegExp(`^${v}$`, 'i').test(p.trim()));
  if (parts.length) return `${v} ${[...new Set(parts.map((p) => p.trim()))].join(' ')}`;
  const layout = name.match(/\b(endurance|outer|paddock|mulsanne|national|classic|short|curva grande|school)\b/i);
  if (layout) return `${v} ${layout[1]![0]!.toUpperCase()}${layout[1]!.slice(1)}`;
  return v === 'Silverstone' && /silverstone international/i.test(name) ? 'Silverstone International' : v;
}
/** LMU names a car by its livery file: "BMW GT3 Custom Team 2026 #397:LM". */
export const tidyCar = (car: string | null | undefined) =>
  mend(String(car ?? '')).replace(/:[A-Za-z0-9]+$/, '').replace(/\s*#397$/, '').replace(/\s*Custom Team/, '').trim();

/** Race classes from a feed's list or, when it has none, from words in a title ("LMGTE Fixed", "LMP2 & GT3"). */
export function classesIn(list: string[] | null | undefined, text = ''): string[] {
  const src = list?.length ? list.join(' ') : text;
  const out: string[] = [];
  if (/hyper/i.test(src)) out.push('Hypercar');
  if (/lmp2/i.test(src)) out.push('LMP2');
  if (/lmp3/i.test(src)) out.push('LMP3');
  if (/gt3/i.test(src)) out.push('LMGT3');
  if (/gte/i.test(src)) out.push('LMGTE');
  if (/garage 56/i.test(src)) out.push('Garage 56');
  return out;
}
export const RACE_CLASSES = ['Hypercar', 'LMP2', 'LMP3', 'LMGT3', 'LMGTE', 'Garage 56'];
