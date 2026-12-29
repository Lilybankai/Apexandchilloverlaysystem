/** Track identity and wording: names people say, corner names, and the desktop's catalogue key. */
import { CATALOG } from './catalog.ts';

/** As the desktop's `trackKey` (src/telemetry/trackMap.ts): layout name plus length to 10 m. */
export function trackKey(name: string, lengthM: number): string {
  const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'unknown';
  return `${slug}-${Math.round(lengthM / 10) * 10}`;
}
export const catalogFor = (name: string, lengthM: number) => CATALOG[trackKey(name, lengthM)] ?? null;

/** Some iRacing names reached the cloud with their accents double-encoded ("AutÃ³dromo"). */
export function cleanName(s: string): string {
  if (!/[ÃÂ][\u0080-\u00bf]/.test(s)) return s;
  try { return decodeURIComponent([...s].map((c) => { const n = c.charCodeAt(0); return n < 256 ? `%${n.toString(16).padStart(2, '0')}` : encodeURIComponent(c); }).join('')); } catch { return s; }
}

const SHORT: [RegExp, string][] = [
  [/enzo e dino ferrari/i, 'Imola'], [/nazionale monza/i, 'Monza'], [/jos. carlos pace/i, 'Interlagos'], [/algarve/i, 'Portimão'],
  [/la sarthe/i, 'Le Mans'], [/spa-francorchamps/i, 'Spa'], [/circuit of the americas/i, 'COTA'], [/^cota\b/i, 'COTA'], [/daytona/i, 'Daytona'],
  [/fuji/i, 'Fuji'], [/long beach/i, 'Long Beach'], [/lusail/i, 'Lusail'], [/road atlanta/i, 'Road Atlanta'], [/sebring/i, 'Sebring'],
  [/laguna seca/i, 'Laguna Seca'], [/watkins glen/i, 'Watkins Glen'], [/barcelona/i, 'Barcelona'], [/silverstone/i, 'Silverstone'],
  [/bahrain/i, 'Bahrain'], [/paul ricard/i, 'Paul Ricard'], [/indianapolis/i, 'Indianapolis'],
];
/** Words that tell one layout of a circuit from another; the plain grand prix layout needs none. */
const LAYOUT = /\b(short|national|international|school|classic|outer|paddock|endurance|mulsanne|curva grande|elms|1a-v2-short|1a-v2|1a|3a)\b/i;
export function shortTrack(raw: string): string {
  const name = cleanName(raw);
  const hit = SHORT.find(([re]) => re.test(name));
  if (!hit) return name.replace(/ - (Grand Prix|Full Course)$/i, '');
  // "International" is part of these circuits' own names, not a layout.
  const rest = name.replace(/algarve international|bahrain international|lusail international|sebring international|daytona international|watkins glen international/i, '');
  const layout = LAYOUT.exec(rest)?.[1];
  return layout ? `${hit[1]} ${/^(elms|1a|3a)/i.test(layout) ? layout.toUpperCase() : layout.toLowerCase()}` : hit[1];
}
export const shortClass = (cls: string, sim: string) => (sim === 'lmu' && cls === 'GT3' ? 'LMGT3' : cls.replace(/_/g, ' '));

/**
 * Named corners, as groups of catalogue corners. The desktop numbers corners and has no names,
 * so only layouts checked against the catalogue (order, direction, distance) are here;
 * everything else reads "Turn 5", which is C5 on the PC.
 */
export const CORNER_NAMES: Record<string, readonly (readonly [string, readonly number[]])[]> = {
  'autodromo-enzo-e-dino-ferrari-4900': [
    ['Tamburello', [1, 2, 3]], ['Villeneuve', [4, 5]], ['Tosa', [6]], ['Piratella', [7]],
    ['Acque Minerali', [8]], ['Variante Alta', [9, 10]], ['Rivazza', [11]],
  ],
};
