/** Reminder rules. Pure; reminders.ts does the scheduling. */
export type Reminder = { id: string; title: string; track: string; startsAt: string; /** the phone's own id; null while race alerts are off, or on the web */ notifId: string | null };
/** iOS keeps 64 pending notifications for the whole app and silently drops the rest: leave room. */
export const MAX_REMINDERS = 50;
const LEADS = [15, 5, 1];
/** When to say it: 15 minutes before, or later if that has gone. Null when the race is about to start. */
export function remindAt(startsAt: string, now: number): { at: number; lead: number } | null {
  const start = Date.parse(startsAt);
  if (Number.isNaN(start)) return null;
  for (const lead of LEADS) if (start - lead * 60000 >= now + 5000) return { at: start - lead * 60000, lead };
  return null;
}
export const prune = (list: Reminder[], now: number) => list.filter((r) => Date.parse(r.startsAt) > now).sort((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt));
export type Check = 'ok' | 'too_late' | 'full';
export function canAdd(list: Reminder[], startsAt: string, now: number): Check {
  if (!remindAt(startsAt, now)) return 'too_late';
  return prune(list, now).length >= MAX_REMINDERS ? 'full' : 'ok';
}
/** What to schedule and cancel so the phone matches the list. */
export function plan(list: Reminder[], alertsOn: boolean, now: number) {
  const live = prune(list, now);
  return { live, schedule: alertsOn ? live.filter((r) => !r.notifId && remindAt(r.startsAt, now)) : [], cancel: alertsOn ? [] : live.filter((r) => r.notifId) };
}
