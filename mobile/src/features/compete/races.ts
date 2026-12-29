/** Turns the two calendars into one kind of row, and says which rows I run. Pure. */
import { classesIn, shortTrack, venue } from './names.ts';
import type { Dailies, LeaguePayload, Origin, TrackMap } from './scheduleCore';

export type Race = {
  /** kind:key:startsAt, as on the desktop: two bells on one start are one bell. */
  id: string; kind: 'league' | 'daily' | 'series'; title: string; track: string; venue: string; classes: string[]; startsAt: string;
  facts: string[]; map: TrackMap | null; url: string | null;
};
const mins = (n: number) => (n >= 120 && n % 60 === 0 ? `${n / 60} hours` : `${Math.round(n)} min`);
const byStart = (a: Race, b: Race) => Date.parse(a.startsAt) - Date.parse(b.startsAt);

export function leagueRaces(p: LeaguePayload | null | undefined): Race[] {
  const out: Race[] = [];
  for (const l of p?.leagues ?? []) for (const r of l.races ?? []) {
    if (r.status === 'done' || !r.startsAt || Number.isNaN(Date.parse(r.startsAt))) continue;
    out.push({
      id: `league:${r.id}:${r.startsAt}`, kind: 'league', title: r.name, track: shortTrack(r.track?.name), venue: venue(r.track?.name),
      classes: classesIn(null, l.hint || l.name), startsAt: r.startsAt, facts: l.label && l.label !== r.name ? [l.label] : [], map: null, url: simgrid(r.signupUrl) ?? simgrid(l.url),
    });
  }
  return out.sort(byStart);
}
/** Only ever open SimGrid itself from a feed. */
export const simgrid = (u: string | null | undefined) => (u && /^https:\/\/(www\.)?thesimgrid\.com\//.test(u) ? u : null);

export function dailyRaces(p: Dailies | null | undefined): Race[] {
  const out: Race[] = [];
  const add = (kind: 'daily' | 'series', key: string, e: { title: string; track: string; classes?: string[]; raceMin?: number | null; eventMin?: number | null; fixedSetup?: boolean | null; map?: TrackMap | null }, startsAt: string, extra?: string) => {
    const facts = [e.raceMin ? mins(e.raceMin) : e.eventMin ? `${mins(e.eventMin)} in all` : '',
      e.fixedSetup === true && !/fixed/i.test(e.title) ? 'fixed setup' : e.fixedSetup === false && !/open/i.test(e.title) ? 'open setup' : '', extra ?? ''].filter(Boolean);
    out.push({ id: `${kind}:${key}:${startsAt}`, kind, title: e.title, track: shortTrack(e.track), venue: venue(e.track), classes: classesIn(e.classes, e.title), startsAt, facts, map: e.map?.d ? e.map : null, url: null });
  };
  for (const t of p?.tiers ?? []) for (const u of t.upcoming ?? []) add('daily', `${t.key}-${u.title}`, u, u.startsAt, t.badge);
  for (const s of p?.series ?? []) for (const slot of s.slots ?? []) add('series', s.seriesId ?? s.title, s, slot.startsAt, s.typeLabel);
  return out.sort(byStart);
}
/** "LMGT3 at Bahrain, 60 min". The class is left out when the title already says it. */
export function raceLine(r: Race): string {
  const cls = r.classes.filter((c) => !r.title.toLowerCase().includes(c.toLowerCase()));
  const names = cls.length > 2 ? `${cls.slice(0, -1).join(', ')} and ${cls.at(-1)}` : cls.join(' and ');
  return [names ? `${names} at ${r.track}` : r.track, ...r.facts].join(', ');
}

/** What I say I run, kept on the phone. Null means all of them. */
export type Runs = { classes: string[] | null; tracks: string[] | null };
export const ALL: Runs = { classes: null, tracks: null };
/** What is missing from my list, or null when I can run it. A race whose class nobody published is never hidden for it. */
export function missing(r: Race, runs: Runs): string | null {
  if (runs.classes && r.classes.length && !r.classes.some((c) => runs.classes!.includes(c))) return r.classes.join(' or ');
  if (runs.tracks && !runs.tracks.includes(r.venue)) return r.venue;
  return null;
}
/** A line of doubt about the calendar, or null when it can be trusted. */
export function calendarNote(origin: Origin | 'league', ageSec: number): string | null {
  const days = Math.floor(ageSec / 86400);
  if (origin === 'league') return days >= 2 ? `Last updated ${days} days ago. Check SimGrid before you plan around it.` : null;
  if (origin === 'stale') return "From last week's calendar. The tracks may have changed.";
  if (origin === 'public' && days >= 1) return `Last updated ${days} ${days === 1 ? 'day' : 'days'} ago. The tracks may have changed, so check in the game.`;
  return null;
}
/** 2 d 4 h, 3 h 05 min, 12:34 */
export function countdown(ms: number): string {
  if (ms <= 0) return 'Now';
  const s = Math.floor(ms / 1000), d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60);
  const p = (n: number) => String(n).padStart(2, '0');
  return d ? `${d} d ${h} h` : h ? `${h} h ${p(m)} min` : `${m}:${p(s % 60)}`;
}
