/** Plain names for the ids the sims, the results and the boards use. Pure. */
export const SIM_NAMES: Record<string, string> = { lmu: 'LMU', iracing: 'iRacing', r3e: 'RaceRoom' };
export const simName = (sim: string | null | undefined) => SIM_NAMES[sim ?? ''] ?? (sim || 'Unknown sim');

const CLASSES: Record<string, string> = { GT3: 'LMGT3', LMP2_ELMS: 'LMP2 ELMS', HYPERCAR: 'Hypercar', HYPER: 'Hypercar', GTE: 'LMGTE', INNOVATIVE: 'Garage 56', UNKNOWN: 'Other cars' };
export function className(cls: string | null | undefined, sim = 'lmu'): string {
  const raw = (cls ?? '').trim();
  if (!raw) return 'No class';
  if (sim !== 'lmu') return raw.toUpperCase() === 'UNKNOWN' ? 'Other cars' : raw;
  return CLASSES[raw.toUpperCase()] ?? raw.replace(/_/g, ' ');
}

/** Some stored names were read as Latin-1: "AutÃ³dromo". */
export function mend(s: string): string {
  return s.replace(/Ã[\u0080-\u00bf]/g, (m) => String.fromCharCode(0xc0 | (m.charCodeAt(1) & 0x3f)));
}
const LMU_TRACKS: [RegExp, string][] = [
  [/sarthe.*mulsanne|lemans.*mulsanne/i, 'Le Mans Mulsanne'], [/sarthe|^lemans/i, 'Le Mans'],
  [/algarve|^portimao/i, 'Portimão'], [/carlos pace|^interlagos/i, 'Interlagos'], [/enzo e dino|^imola/i, 'Imola'],
  [/monza.*curva/i, 'Monza Curva Grande'], [/nazionale monza|^monza/i, 'Monza'],
  [/bahrain.*endurance/i, 'Bahrain Endurance'], [/bahrain.*outer/i, 'Bahrain Outer'], [/bahrain.*paddock/i, 'Bahrain Paddock'], [/^bahrain/i, 'Bahrain'],
  [/barcelona/i, 'Barcelona'], [/spa.*endurance/i, 'Spa Endurance'], [/spa-francorchamps|^spa(wec|elms|$)/i, 'Spa'],
  [/cota.*national/i, 'COTA National'], [/of the americas|^cota/i, 'COTA'], [/^daytona/i, 'Daytona'],
  [/fuji.*classic/i, 'Fuji Classic'], [/^fuji/i, 'Fuji'], [/lusail short|qatar.*short/i, 'Lusail Short'], [/lusail|^qatar/i, 'Lusail'],
  [/long ?beach/i, 'Long Beach'], [/indianapolis/i, 'Indianapolis'], [/road ?atlanta/i, 'Road Atlanta'], [/laguna ?seca/i, 'Laguna Seca'],
  [/watkins.*short/i, 'Watkins Glen Short'], [/^watkins/i, 'Watkins Glen'], [/sebring.*school/i, 'Sebring School'], [/^sebring/i, 'Sebring'],
  [/silverstone.*national/i, 'Silverstone National'], [/silverstone.*international/i, 'Silverstone International'],
  [/silverstone.*elms/i, 'Silverstone ELMS'], [/^silverstone/i, 'Silverstone'],
  [/^paul ?ricard(?: - |_)?(.*)$/i, 'Paul Ricard'],
];
/** "MonzaWEC", "Autodromo Nazionale Monza" -> Monza. Other sims keep their own names, less the plain "Grand Prix". */
export function trackName(raw: string | null | undefined, sim = 'lmu'): string {
  const name = mend((raw ?? '').trim());
  if (!name) return 'Unknown track';
  if (sim !== 'lmu') {
    // RaceRoom repeats a layout's name: "Brands Hatch - Grand Prix - Grand Prix".
    return [...new Set(name.split(' - '))].filter((p, i) => i === 0 || p !== 'Grand Prix').join(' - ');
  }
  for (const [re, label] of LMU_TRACKS) {
    const m = re.exec(name);
    if (m) return label === 'Paul Ricard' && m[1] && !/^(elms|wec)$/i.test(m[1]) ? `Paul Ricard ${m[1]}` : label;
  }
  return name.replace(/(WEC|ELMS)$/, '').replace(/_/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2').trim();
}

/** "BMW GT3 Custom Team 2026 #397:LM" -> BMW GT3. A real team's entry keeps the team's name: the feed gives no model. */
export function carName(raw: string | null | undefined): string {
  return mend((raw ?? '').trim()).replace(/\s*#\d+(:\S+)?$/, '').replace(/\s+(ELMS )?Custom Team( \d{4})?$/i, '').replace(/\s+20\d\d$/, '').trim();
}
