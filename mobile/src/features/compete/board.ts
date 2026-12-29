/** Leaderboard logic: which boards exist, gaps to me, and keeping my row in sight. Pure. */
export type FilterRow = { track_id: string; track_name: string; car_class: string; car: string; condition: string; laps: number };
export type BoardRow = {
  rank: number; driver_id: string; display_name: string; car: string; lap_ms: number; set_at: string; is_you: boolean;
  has_trace: boolean; condition: string; wetness: number | null; legacy_wet: boolean;
};
export type BoardPick = { trackId: string; cls: string; condition: string };
export type BoardOption = BoardPick & { trackName: string; laps: number };
export type MyLap = { sim: string; track_id: string; track_name: string; car_class: string; condition: string; lap_ms: number; set_at: string };

/** One entry per track, class and surface. The RPC splits them by car; a driver has one lap per board, so the sum is the driver count. */
export function boardsFrom(rows: FilterRow[]): BoardOption[] {
  const m = new Map<string, BoardOption>();
  for (const r of rows) {
    const condition = r.condition || 'dry', k = `${r.track_id}|${r.car_class}|${condition}`, b = m.get(k);
    if (b) b.laps += r.laps;
    else m.set(k, { trackId: r.track_id, trackName: r.track_name, cls: r.car_class, condition, laps: r.laps });
  }
  return [...m.values()];
}
const same = (a: BoardPick, b: BoardPick) => a.trackId === b.trackId && a.cls === b.cls && a.condition === b.condition;
/** What I chose, else where I last set a time, else the busiest dry board. */
export function defaultBoard(boards: BoardOption[], mine: MyLap[], sim: string, chosen?: BoardPick | null): BoardOption | null {
  const held = chosen && boards.find((b) => same(b, chosen));
  if (held) return held;
  for (const l of [...mine].filter((x) => x.sim === sim).sort((a, b) => Date.parse(b.set_at) - Date.parse(a.set_at))) {
    const b = boards.find((x) => same(x, { trackId: l.track_id, cls: l.car_class, condition: l.condition }));
    if (b) return b;
  }
  return [...boards].sort((a, b) => Number(b.condition === 'dry') - Number(a.condition === 'dry') || b.laps - a.laps)[0] ?? null;
}
/** Their lap against mine: minus means they are quicker. With no lap of mine, the gap to the leader. */
export function gapFor(row: Pick<BoardRow, 'lap_ms'>, rows: BoardRow[]): number | null {
  const ref = rows.find((r) => r.is_you) ?? rows[0];
  return ref ? row.lap_ms - ref.lap_ms : null;
}
export type BoardItem = { kind: 'row'; row: BoardRow } | { kind: 'more'; hidden: number };
/** The first `shown` rows; when I am further down, a break and then me with a neighbour either side. */
export function layoutBoard(rows: BoardRow[], shown: number): BoardItem[] {
  const row = (r: BoardRow): BoardItem => ({ kind: 'row', row: r });
  const out = rows.slice(0, shown).map(row);
  if (rows.length <= shown) return out;
  const me = rows.findIndex((r) => r.is_you);
  if (me < shown) {
    // On the last visible row I would have nobody behind me.
    const end = me === shown - 1 ? shown + 1 : shown;
    if (end > shown) out.push(row(rows[shown]!));
    if (rows.length > end) out.push({ kind: 'more', hidden: rows.length - end });
    return out;
  }
  const from = Math.max(shown, me - 1), to = Math.min(rows.length, me + 2);
  if (from > shown) out.push({ kind: 'more', hidden: from - shown });
  out.push(...rows.slice(from, to).map(row));
  if (to < rows.length) out.push({ kind: 'more', hidden: rows.length - to });
  return out;
}
/** "today", "on Friday" ("Fri" when short), "3 Dec". */
export function lapAge(iso: string, now: number, short = false): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const day = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const n = Math.round((day(new Date(now)) - day(d)) / 86400000);
  if (n <= 0) return 'today';
  if (n === 1) return 'yesterday';
  const wk = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][d.getDay()]!;
  if (n < 7) return short ? wk.slice(0, 3) : `on ${wk}`;
  const y = d.getFullYear() === new Date(now).getFullYear() ? '' : ` ${d.getFullYear()}`;
  return `${d.getDate()} ${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][d.getMonth()]}${y}`;
}
