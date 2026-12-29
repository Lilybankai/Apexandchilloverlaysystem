/** -1 and non-finite are the desktop feed's "unknown"; both print as a dash. */
export const known = (n: number | null | undefined): n is number => typeof n === 'number' && Number.isFinite(n) && n !== -1;

/** 102814 -> 1:42.814 */
export function lapTime(ms: number | null | undefined): string {
  if (!known(ms) || ms <= 0) return '–';
  const t = Math.round(ms);
  const m = Math.floor(t / 60000);
  const s = ((t % 60000) / 1000).toFixed(3);
  return m ? `${m}:${s.padStart(6, '0')}` : s;
}
/** Signed gap in seconds from milliseconds: +0.204 */
export function gap(ms: number | null | undefined, digits = 3): string {
  if (ms === null || ms === undefined || !Number.isFinite(ms)) return '–';
  return `${ms > 0 ? '+' : ms < 0 ? '-' : ''}${(Math.abs(ms) / 1000).toFixed(digits)}`;
}
/** 9952 -> 2:45:52; 75 -> 1:15 */
export function clock(sec: number | null | undefined): string {
  if (!known(sec) || sec < 0) return '–';
  const t = Math.floor(sec), h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), s = t % 60;
  const p = (n: number) => String(n).padStart(2, '0');
  return h ? `${h}:${p(m)}:${p(s)}` : `${m}:${p(s)}`;
}
export function duration(ms: number): string {
  const min = Math.round(ms / 60000);
  return min < 60 ? `${min} min` : `${Math.floor(min / 60)} h ${min % 60} min`;
}
export const hhmm = (d: Date) => `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
export function dayLabel(d: Date, now = new Date()): string {
  const day = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const n = Math.round((day(d) - day(now)) / 86400000);
  if (n === 0) return 'Today';
  if (n === 1) return 'Tomorrow';
  const wk = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][d.getDay()]!;
  return n > 1 && n < 7 ? wk : `${wk} ${d.getDate()} ${['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'][d.getMonth()]}`;
}
export function ago(sec: number): string {
  if (sec < 60) return `${Math.max(0, Math.round(sec))}s ago`;
  if (sec < 3600) return `${Math.round(sec / 60)} min ago`;
  if (sec < 86400) return `${Math.round(sec / 3600)} h ago`;
  return `${Math.round(sec / 86400)} d ago`;
}
export const ordinal = (n: number) => {
  const v = n % 100;
  return `${n}${v >= 11 && v <= 13 ? 'th' : (['th', 'st', 'nd', 'rd'][n % 10] ?? 'th')}`;
};
