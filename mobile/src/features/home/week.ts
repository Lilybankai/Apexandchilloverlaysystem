/** "Your week": Monday to Sunday from per-day, per-track activity rows. */
export type ActivityRow = { day: string; laps: number; clean_laps: number; driving_ms: number; distance_m: number };
export type WeekDay = { label: string; key: string; clean: number; today: boolean };
export type Week = { days: WeekDay[]; clean: number; laps: number; drivingMs: number };

const LABELS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
/** The desktop files every lap under its UTC day, so "today" here is the UTC day too. */
export const dayKey = (d: Date) => d.toISOString().slice(0, 10);
export function weekKeys(now: Date): string[] {
  const back = (now.getUTCDay() + 6) % 7;
  return LABELS.map((_, i) => dayKey(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - back + i))));
}
const n = (v: unknown) => Math.max(0, Number(v) || 0);

export function buildWeek(rows: ActivityRow[], now: Date): Week {
  const today = dayKey(now);
  const days = weekKeys(now).map((key, i) => ({ key, label: LABELS[i]!, clean: 0, today: key === today }));
  const week: Week = { days, clean: 0, laps: 0, drivingMs: 0 };
  for (const r of rows) {
    const d = days.find((x) => x.key === String(r.day).slice(0, 10));
    if (!d) continue;
    d.clean += n(r.clean_laps);
    week.clean += n(r.clean_laps);
    week.laps += n(r.laps);
    week.drivingMs += n(r.driving_ms);
  }
  return week;
}
/** Bar height 0..1 against the best day; a day with any laps stays visible. */
export const barHeight = (clean: number, best: number) => (clean <= 0 || best <= 0 ? 0 : Math.max(0.08, clean / best));
