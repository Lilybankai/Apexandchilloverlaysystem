/** The board: pages of buttons, how they are edited, and how they fill the screen. Pure. */
import { actionFor, worksIn, type Sim } from './actions.ts';

export const COLOURS = ['white', 'cyan', 'violet', 'amber', 'green'] as const;
export type Colour = (typeof COLOURS)[number];
export type Key = { id: number; action: string; span: 1 | 2; colour: Colour; hold: boolean };
export type Page = { id: number; name: string; keys: Key[] };
export type Board = { pages: Page[] };
export const MAX_KEYS = 24, MAX_PAGES = 8, NAME_MAX = 16;

export const makeKey = (id: number, action: string, colour: Colour = 'white', wide = false): Key =>
  ({ id, action, colour, span: wide || actionFor(action)?.step ? 2 : 1, hold: !!actionFor(action)?.hold });

type Ready = { name: string; keys: Record<Sim, [string, Colour, 'wide'?][]> };
const overlays = (last: string): Ready['keys']['lmu'] => [['overlay.show', 'cyan'], ['overlay.hide', 'white'], ['overlay.toggle', 'cyan'], ['overlay.refresh', 'white'], ['widget.tyres.mode', 'cyan'], ['dash.infoToggle', 'cyan'], [last, 'violet'], ['overlay.resetLayout', 'white'], ['overlay.background', 'white']];
const radio: Ready['keys']['lmu'] = [['engineer.ask', 'violet', 'wide'], ['engineer.call.flags', 'amber'], ['engineer.call.gapAhead', 'cyan'], ['engineer.call.gapBehind', 'cyan'], ['engineer.call.position', 'cyan'],
  ['engineer.call.fuel', 'green'], ['engineer.call.lapsLeft', 'green'], ['engineer.call.tyres', 'white'], ['engineer.call.damage', 'white'], ['engineer.call.lastLap', 'white'], ['engineer.call.trackLimits', 'white']];
const cursor: [string, Colour][] = [['pit.rowUp', 'cyan'], ['pit.valueInc', 'green'], ['pit.rowDown', 'cyan'], ['pit.valueDec', 'amber']];
export const READY: Ready[] = [
  { name: 'Pit stop', keys: {
    lmu: [['pit.request', 'cyan', 'wide'], ['pit.tyreCompound', 'white'], ['pit.virtualEnergy', 'green'], ['pit.fuelFull', 'green'], ['companion.confirmPit', 'violet'], ['pit.clearService', 'white'], ['pit.serveStopGo', 'amber']],
    iracing: [['irpit.tyresAll', 'cyan'], ['irpit.tyresNone', 'white'], ['irpit.fuelToFinish', 'green'], ['irpit.fuel', 'green'], ['irpit.fastRepair', 'amber'], ['irpit.compound', 'cyan'], ['irpit.tearoff', 'white'], ['irpit.pressure.all', 'white'], ['irpit.clear', 'white']],
    r3e: [],
  } },
  { name: 'Overlays', keys: { lmu: overlays('overlay.interact'), iracing: overlays('irpit.toggle'), r3e: overlays('r3epit.toggle') } },
  { name: 'Radio', keys: { lmu: radio, iracing: radio, r3e: radio } },
  // The registry has no action per aid, on purpose: the four pit-menu buttons walk the aid rows in LMU.
  { name: 'Driving aids', keys: { lmu: cursor, iracing: [], r3e: [] } },
  { name: 'Pit menu', keys: { lmu: [], iracing: cursor, r3e: [] } },
];
export const readyFor = (sim: Sim) => READY.filter((r) => r.keys[sim].length);
const nextId = (b: Board) => 1 + Math.max(0, ...b.pages.flatMap((p) => [p.id, ...p.keys.map((k) => k.id)]));

export function addReady(b: Board, r: Ready, sim: Sim): Board {
  if (b.pages.length >= MAX_PAGES) return b;
  const id = nextId(b);
  return { pages: [...b.pages, { id, name: r.name, keys: r.keys[sim].map(([a, c, w], i) => makeKey(id + 1 + i, a, c, !!w)) }] };
}
export const starter = (sim: Sim): Board => readyFor(sim).reduce((b, r) => addReady(b, r, sim), { pages: [] } as Board);
export const addBlank = (b: Board): Board => (b.pages.length >= MAX_PAGES ? b : { pages: [...b.pages, { id: nextId(b), name: `Page ${b.pages.length + 1}`, keys: [] }] });
export const renamePage = (b: Board, page: number, name: string): Board => mapPage(b, page, (p) => ({ ...p, name: name.slice(0, NAME_MAX) }));
/** The last page cannot go: there would be nowhere to put a button. */
export const removePage = (b: Board, page: number): Board => (b.pages.length < 2 ? b : { pages: b.pages.filter((p) => p.id !== page) });

const mapPage = (b: Board, page: number, f: (p: Page) => Page): Board => ({ pages: b.pages.map((p) => (p.id === page ? f(p) : p)) });
export function addKey(b: Board, page: number, action: string): Board {
  if (!actionFor(action)) return b;
  return mapPage(b, page, (p) => (p.keys.length >= MAX_KEYS ? p : { ...p, keys: [...p.keys, makeKey(nextId(b), action)] }));
}
export const removeKey = (b: Board, page: number, key: number): Board => mapPage(b, page, (p) => ({ ...p, keys: p.keys.filter((k) => k.id !== key) }));
/** Put one button where another is; the ones between move along. */
export const moveKey = (b: Board, page: number, key: number, to: number): Board => mapPage(b, page, (p) => {
  const from = p.keys.findIndex((k) => k.id === key), at = p.keys.findIndex((k) => k.id === to);
  if (from < 0 || at < 0 || from === at) return p;
  const keys = [...p.keys];
  keys.splice(at, 0, ...keys.splice(from, 1));
  return { ...p, keys };
});
export const changeKey = (b: Board, page: number, key: number, change: Partial<Pick<Key, 'span' | 'colour' | 'hold'>>): Board =>
  mapPage(b, page, (p) => ({ ...p, keys: p.keys.map((k) => (k.id === key ? tidy({ ...k, ...change }) : k)) }));
const tidy = (k: Key): Key => (actionFor(k.action)?.step ? { ...k, span: 2, hold: false } : k);

/** A saved board as read back: anything unknown is dropped, so an old or damaged one never breaks the screen. */
export function clean(raw: unknown, sim: Sim): Board {
  const pages = (raw as Board | null)?.pages;
  if (!Array.isArray(pages) || !pages.length) return starter(sim);
  let id = 0;
  return { pages: pages.slice(0, MAX_PAGES).map((p) => ({
    id: ++id,
    name: typeof p?.name === 'string' ? p.name.slice(0, NAME_MAX) : 'Page',
    keys: (Array.isArray(p?.keys) ? p.keys : []).flatMap((k): Key[] => {
      const a = actionFor(k?.action);
      if (!a || !worksIn(a, sim)) return [];
      return [tidy({ id: ++id, action: a.id, span: k.span === 2 ? 2 : 1, colour: COLOURS.includes(k.colour) ? k.colour : 'white', hold: k.hold === true })];
    }).slice(0, MAX_KEYS),
  })) };
}

export type Slot = { col: number; row: number; span: number };
/** In order, left to right; a wide button that does not fit starts the next row. */
export function pack(spans: number[], cols: number) {
  let col = 0, row = 0, holes = 0;
  const slots = spans.map((s): Slot => {
    if (col + s > cols) { holes += cols - col; col = 0; row++; }
    const at = { col, row, span: s };
    col += s;
    return at;
  });
  return { slots, rows: spans.length ? row + 1 : 0, holes };
}

export const MIN_KEY = 64, MIN_WIDTH = 84, MAX_HEIGHT = 300;
/** The number of columns that makes the buttons biggest without scrolling. `h` over the space means: scroll. */
export function fit(spans: number[], width: number, height: number, gap: number) {
  let best: { cols: number; w: number; h: number; slots: Slot[]; rows: number; score: number } | null = null;
  for (let cols = 2; cols <= 8; cols++) {
    const w = (width - gap * (cols - 1)) / cols;
    if (cols > 2 && w < MIN_WIDTH) break;
    const { slots, rows, holes } = pack(spans, cols);
    const room = (height - gap * (rows - 1)) / Math.max(1, rows);
    const h = Math.max(MIN_KEY, Math.min(room, MAX_HEIGHT, w * 1.7));
    const score = Math.min(w, h) - holes * 8 - Math.max(0, h - room) * 10;
    if (!best || score > best.score) best = { cols, w, h, slots, rows, score };
  }
  return best!;
}
