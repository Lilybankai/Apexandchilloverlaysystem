/**
 * A faithful port of the reading half of electron/control-panel/schedule-core.js
 * (restoreDailies, restoreLeague, enrichPublic, dailiesFromFeed, leagueFromFeed).
 * Change the desktop's file first, then this one. Pure: `now` is always passed in.
 */
export const UPCOMING_PER_TIER = 8;
export type TrackMap = { d: string; view: number };
export type DailyEvent = {
  title: string; track: string; scene?: string | null; seriesId?: string | null; classes?: string[]; minutesUtc?: number[]; registrationLeadMin?: number | null;
  raceMin?: number | null; eventMin?: number | null; qualiMin?: number | null; tyreSets?: number | null; tyreWarmers?: boolean | null;
  fixedSetup?: boolean | null; maxPlayers?: number | null; map?: TrackMap | null;
};
export type Start = Omit<DailyEvent, 'minutesUtc' | 'registrationLeadMin' | 'qualiMin'> & { startsAt: string; registrationOpens: string | null };
export type Tier = { key: string; label: string; badge?: string; cadenceMin?: number; events?: DailyEvent[]; next?: Start | null; upcoming?: Start[] };
export type Slot = { id: string; startsAt: string; isRegistered?: boolean; registrations?: number; registrationOpens?: string | null };
export type Series = Omit<DailyEvent, 'minutesUtc'> & { typeLabel?: string; type?: string; slots?: Slot[]; next?: Slot; registered?: boolean; teamEvent?: boolean };
export type Dailies = { ok?: boolean; tiers?: Tier[]; series?: Series[]; weekStart?: string | null; fetchedAt?: string };
export type Round = { id: number; name: string; startsAt: string | null; ended?: boolean; status?: string; track?: { name?: string; photo?: string } | null; signupUrl?: string | null; resultsAvailable?: boolean };
export type League = { id: number; name: string; label?: string; hint?: string; day?: string; url: string; resultsUrl?: string; accepting?: boolean; races?: Round[]; next?: Round | null };
export type LeaguePayload = { ok?: boolean; leagues?: League[]; fetchedAt?: string };
export type FeedRow<T> = { payload: T; fetched_at: string; age_sec: number } | null;
export type Feed = { ok?: boolean; league?: FeedRow<LeaguePayload>; dailies?: FeedRow<Dailies>; dailies_public?: FeedRow<Dailies> };

/** `next` and `upcoming` in a saved copy are instants for the day it was read; the pattern in minutesUtc is what lasts. */
export function restoreDailies(payload: Dailies, now: number): Dailies {
  const at = Number.isFinite(now) ? now : Date.now();
  const tiers = (payload.tiers || []).map((tier) => {
    const upcoming: Start[] = [];
    for (const ev of tier.events || []) {
      for (const min of ev.minutesUtc || []) {
        // Three UTC days, filtered: a local day straddles two at any offset but zero.
        for (let k = 0; k <= 2; k += 1) {
          const d = new Date(at + (k - 1) * 86400000);
          const ms = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) + min * 60000;
          if (ms < at) continue;
          upcoming.push({
            seriesId: ev.seriesId, title: ev.title, track: ev.track, scene: ev.scene, classes: ev.classes,
            startsAt: new Date(ms).toISOString(),
            registrationOpens: ev.registrationLeadMin === null || ev.registrationLeadMin === undefined ? null : new Date(ms - ev.registrationLeadMin * 60000).toISOString(),
            raceMin: ev.raceMin, eventMin: ev.eventMin, tyreSets: ev.tyreSets, tyreWarmers: ev.tyreWarmers,
            fixedSetup: ev.fixedSetup, maxPlayers: ev.maxPlayers, map: ev.map,
          });
        }
      }
    }
    upcoming.sort((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt));
    const trimmed = upcoming.slice(0, UPCOMING_PER_TIER);
    return { ...tier, next: trimmed[0] || null, upcoming: trimmed };
  });
  const series: Series[] = [];
  for (const s of payload.series || []) {
    const slots = (s.slots || []).filter((slot) => Date.parse(slot.startsAt) >= at);
    if (!slots.length) continue;
    series.push({ ...s, slots, next: slots[0], registered: slots.some((x) => x.isRegistered) });
  }
  series.sort((a, b) => Date.parse(a.next!.startsAt) - Date.parse(b.next!.startsAt));
  return { ...payload, tiers, series };
}

/** A round whose start has passed is done; SimGrid's own "next" stands while it is ahead; failing that, the first open round. */
export function restoreLeague(payload: LeaguePayload, now: number): LeaguePayload {
  const at = Number.isFinite(now) ? now : Date.now();
  const leagues = (payload.leagues || []).map((league) => {
    const races = (league.races || []).map((race) => {
      const startMs = race.startsAt ? Date.parse(race.startsAt) : NaN;
      const done = !!race.ended || (!Number.isNaN(startMs) && startMs < at);
      let status = race.status === 'next' ? 'next' : 'upcoming';
      if (done) status = 'done';
      return { ...race, status };
    });
    if (!races.some((r) => r.status === 'next')) {
      const firstOpen = races.find((r) => r.status === 'upcoming');
      if (firstOpen) firstOpen.status = 'next';
    }
    return { ...league, races, next: races.find((r) => r.status === 'next') || null };
  });
  return { ...payload, leagues };
}

const WEEK_MS = 7 * 86400000;
const squash = (text: unknown) => String(text || '').toLowerCase().replace(/[^a-z]/g, '');

/** LMU changes the circuits at weekStart + 7 days. A copy with no weekStart is trusted for a day. */
function appCopyCurrent(payload: Dailies, fetchedAt: string, now: number): boolean {
  const week = Date.parse(payload.weekStart ?? '');
  if (Number.isFinite(week)) return now < week + WEEK_MS;
  const at = Date.parse(fetchedAt);
  return Number.isFinite(at) && now - at < 86400000;
}

/** The public calendar with the detail it lacks, from a RaceOS copy: rules when the title matches in the tier; name and outline only when the track does too. */
export function enrichPublic(pub: Dailies, app: Dailies | null | undefined): Dailies {
  const known = new Map<string, DailyEvent>();
  for (const tier of app?.tiers || []) for (const ev of tier.events || []) known.set(`${tier.key}|${squash(ev.title)}`, ev);
  const tiers = (pub.tiers || []).map((tier) => ({
    ...tier,
    events: (tier.events || []).map((ev) => {
      const src = known.get(`${tier.key}|${squash(ev.title)}`);
      if (!src) return ev;
      const out: DailyEvent = {
        ...ev, seriesId: src.seriesId ?? null, classes: Array.isArray(src.classes) ? src.classes : [], raceMin: src.raceMin ?? null, qualiMin: src.qualiMin ?? null,
        fixedSetup: src.fixedSetup ?? null, maxPlayers: src.maxPlayers ?? null, tyreSets: src.tyreSets ?? null, tyreWarmers: src.tyreWarmers ?? null,
      };
      const key = squash(String(ev.track || '').replace(/\b(WEC|ELMS)\b/gi, ''));
      if (key.length >= 4 && (squash(src.track).includes(key) || squash(src.scene).includes(key))) {
        out.track = src.track || ev.track; out.scene = src.scene ?? null; out.map = src.map ?? null;
      }
      return out;
    }),
  }));
  return { ...pub, tiers, series: app?.series || [] };
}

export type Origin = 'app' | 'public' | 'stale';
export type Read<T> = { payload: T; fetchedAt: string; ageSec: number };
export function dailiesFromFeed(feed: Feed | null | undefined, now: number): (Read<Dailies> & { origin: Origin }) | null {
  const at = Number.isFinite(now) ? now : Date.now();
  const app = feed?.dailies?.payload ? feed.dailies : null;
  const pub = feed?.dailies_public?.payload ? feed.dailies_public : null;
  let row: NonNullable<FeedRow<Dailies>>, payload: Dailies, origin: Origin;
  if (app && appCopyCurrent(app.payload, app.fetched_at, at)) { row = app; payload = app.payload; origin = 'app'; }
  else if (pub) { row = pub; payload = enrichPublic(pub.payload, app?.payload); origin = 'public'; }
  else if (app) { row = app; payload = app.payload; origin = 'stale'; }
  else return null;
  return { payload: restoreDailies(payload, at), origin, fetchedAt: row.fetched_at, ageSec: Number(row.age_sec) };
}
export function leagueFromFeed(feed: Feed | null | undefined, now: number): Read<LeaguePayload> | null {
  const row = feed?.league?.payload ? feed.league : null;
  if (!row) return null;
  return { payload: restoreLeague(row.payload, now), fetchedAt: row.fetched_at, ageSec: Number(row.age_sec) };
}
