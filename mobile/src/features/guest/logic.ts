/** Guest links in words. Pure: no React, no network. */
import { hhmm } from '../../lib/format.ts';

export const PAGE = 'https://aio.apexandchillracing.co.uk/follow.html';
/** Null = this race. The server ends any link after 24 hours. */
export type Hours = null | 4 | 24;
export type GuestLink = { id: string; race_only: boolean; created_at: string; expires_at: string; finished: boolean; opened_at: string | null };
export type Made = { ok: boolean; reason?: string; id: string; token: string; race_only: boolean; expires_at: string };

/** After the #, so it never reaches a server's logs or a Referer header. */
export const linkUrl = (token: string) => `${PAGE}#${token}`;
export const DEMO_URL = `${PAGE}?demo=1`;

const REASONS: Record<string, string> = {
  too_many: 'You have three links on already. Switch one off first.',
  rate_limited: 'That is a lot of links for one day. Try again tomorrow.',
  not_entitled: 'You need an Apex membership to share a live link.',
  not_signed_in: 'Please sign in again.',
};
export const reasonText = (r?: string) => (r && REASONS[r]) || 'That did not work. Try again.';

export const isOn = (l: GuestLink, now: number) => !l.finished && Date.parse(l.expires_at) > now;

/** "at 22:40", "at 01:10 tomorrow". A link never lasts longer than that. */
function at(iso: string, now: number) {
  const d = new Date(iso);
  return `at ${hhmm(d)}${d.toDateString() === new Date(now).toDateString() ? '' : ' tomorrow'}`;
}
export function endsLine(l: GuestLink, now: number): string {
  if (l.finished) return `Race finished. The result stays up until it ends ${at(l.expires_at, now)}.`;
  return l.race_only ? `Ends with this race, or ${at(l.expires_at, now)} at the latest.` : `Ends ${at(l.expires_at, now)}.`;
}
export function openedLine(l: GuestLink, now: number): string {
  if (!l.opened_at) return 'Nobody has opened it yet.';
  const min = Math.floor((now - Date.parse(l.opened_at)) / 60_000);
  // An open page asks at least every 15 seconds while the race is on.
  if (min < 1) return 'Someone is watching now.';
  return min < 60 ? `Last watched ${min} min ago.` : `Last watched ${Math.round(min / 60)} h ago.`;
}

/** Tokens live on the phone that made them; drop those whose link has gone. */
export const keepTokens = (tokens: Record<string, string>, links: GuestLink[]) =>
  Object.fromEntries(Object.entries(tokens).filter(([id]) => links.some((l) => l.id === id)));
