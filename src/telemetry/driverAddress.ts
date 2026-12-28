/**
 * @file src/telemetry/driverAddress.ts
 * @module telemetry/driverAddress
 *
 * **The engineer calls you by your name — now and then.** Carl, 2026-12: "add
 * the ability for the race engineer to call you by your name, set up on the
 * race engineer screen. Use that name when referencing certain stuff." The
 * Engineer tab's "What should your engineer call you?" field; empty = the
 * radio exactly as before.
 *
 * ## Sparingly, or it is a tic
 * A real engineer says the driver's name at the moments that matter — the
 * start, a place won or lost, a personal best, the flag — and in a reply now
 * and then, never on every line. So:
 *
 * - Only the kinds in {@link NAMED_KINDS} ever carry it. Flags, penalties,
 *   damage, "box this lap", traffic and every other call the driver must act
 *   on stay exactly as they were: a name in front of a safety call is a word
 *   of delay.
 * - At most one named line every {@link NAME_MIN_INTERVAL_MS}, proactive and
 *   replies sharing the clock. The once-a-session moments (the green flag, the
 *   chequered flag, the grid slot) skip that wait — they are rare by nature.
 * - A line already at the length limit is left alone rather than run long.
 *
 * Pure and headless: the caller passes the clock.
 */

import { MAX_SPOKEN_WORDS, spokenWordCount } from './engineerPhrases';

/** The longest name kept, in characters — "Carl", "Big Dave", "Mr Smith". */
export const NAME_MAX_CHARS = 24;
/** And in words. */
export const NAME_MAX_WORDS = 3;

/** Least time between two lines that use the name, ms. */
export const NAME_MIN_INTERVAL_MS = 4 * 60_000;

/**
 * A named line may run this many words past the phrasebook's limit — the
 * name is the extra; a line that would go beyond it is said without the name.
 */
export const NAME_WORD_ALLOWANCE = 2;

/**
 * The proactive kinds that may carry the name, and where it goes: `lead` puts
 * it in front ("Carl, green green green."), `tail` on the end of the line
 * ("Up to P4. Keep it rolling, Carl."). Deliberately short, and deliberately
 * nothing a driver has to act on this second.
 */
export const NAMED_KINDS: Readonly<Record<string, 'lead' | 'tail'>> = {
  raceStart: 'lead',
  checkered: 'tail',
  finalLap: 'tail',
  positionChange: 'tail',
  fastestLapSelf: 'tail',
  qualiPole: 'tail',
  qualiGrid: 'tail',
  practiceLap: 'tail',
};

/** Once-a-session moments: named whatever the interval says. */
export const ALWAYS_NAMED: ReadonlySet<string> = new Set(['raceStart', 'checkered', 'qualiGrid']);

/**
 * The name as the radio may say it: letters (any script), spaces, apostrophes,
 * hyphens and full stops only — no digits, emoji or markup for Piper to trip
 * over — at most {@link NAME_MAX_WORDS} words and {@link NAME_MAX_CHARS}
 * characters, cut at a word. '' when nothing usable is left.
 *
 * Mirrored in electron/engineer-settings.js `cleanDriverName` (main saves
 * through that one) — scripts/test-engineer-name.js holds them together.
 */
export function cleanDriverName(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  let s = raw.normalize('NFKC').replace(/[’‘`´]/g, "'");
  s = s.replace(/[^\p{L}\p{M}' .-]+/gu, ' ');
  s = s.replace(/\s+/g, ' ').trim();
  // Punctuation only between letters: no leading/trailing "-", "'", ".".
  s = s.replace(/^[' .-]+|[' -]+$/g, '').trim();
  if (!/\p{L}/u.test(s)) return '';
  const words = s.split(' ').filter((w) => /\p{L}/u.test(w)).slice(0, NAME_MAX_WORDS);
  let out = '';
  for (const w of words) {
    const next = out ? `${out} ${w}` : w;
    if (next.length > NAME_MAX_CHARS) break;
    out = next;
  }
  if (!out) out = words[0]!.slice(0, NAME_MAX_CHARS);
  return out.replace(/[' -]+$/g, '');
}

/**
 * Put the name into a line. `lead`: "Carl, green green green." `tail`: the
 * last sentence loses its full stop or bang and gains ", Carl." — a line
 * ending in a question mark (or with no end mark) takes the name in front.
 */
export function addressLine(text: string, name: string, place: 'lead' | 'tail'): string {
  const t = String(text ?? '').trim();
  if (!t || !name) return t;
  if (place === 'tail' && /[.!]$/.test(t)) {
    return `${t.replace(/[.!]+$/, '')}, ${name}.`;
  }
  // "Carl, green green green." — an ordinary opening word loses its capital
  // (the transcript reads right; Piper does not care). "P5", "I" and anything
  // not plainly a capitalised word keep theirs.
  const first = /^([A-Z][a-z']*)\b/.exec(t);
  const lower = first && first[1] !== 'I' && first[1]!.length > 1 ? t[0]!.toLowerCase() + t.slice(1) : t;
  return `${name}, ${lower}`;
}

/** The name in a reply already? (case-insensitive, whole words). */
export function mentionsName(text: unknown, name: string): boolean {
  if (!name) return false;
  const esc = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(^|[^\\p{L}])${esc}([^\\p{L}]|$)`, 'iu').test(String(text ?? ''));
}

/**
 * The rate-limited addresser one engineer keeps. Feed it the saved name on
 * every use ({@link setName}); everything else is a pure function of the line,
 * its kind and the clock.
 */
export class DriverAddress {
  private who = '';
  private lastUsedAt = Number.NEGATIVE_INFINITY;

  public constructor(private readonly minIntervalMs: number = NAME_MIN_INTERVAL_MS) {}

  /** The saved name (cleaned again here: the settings file is user-editable). */
  public setName(raw: unknown): void {
    const next = cleanDriverName(raw);
    if (next !== this.who) this.who = next;
  }

  public name(): string {
    return this.who;
  }

  /** May a line use the name now? (Interval only — the kind rules are {@link cue}'s.) */
  public mayUse(now: number): boolean {
    return !!this.who && now - this.lastUsedAt >= this.minIntervalMs;
  }

  /** Record that a line used the name (a cloud reply that chose to). */
  public noteUsed(now: number): void {
    this.lastUsedAt = now;
  }

  /**
   * A proactive line: named if its kind is in {@link NAMED_KINDS}, the
   * interval allows (or the kind is {@link ALWAYS_NAMED}), and the line stays
   * inside the length allowance. Otherwise the line unchanged.
   */
  public cue(text: string, kind: string | null | undefined, now: number): string {
    if (!this.who || !text || !kind) return text;
    const place = Object.prototype.hasOwnProperty.call(NAMED_KINDS, kind) ? NAMED_KINDS[kind] : undefined;
    if (!place) return text;
    if (!ALWAYS_NAMED.has(kind) && !this.mayUse(now)) return text;
    const named = addressLine(text, this.who, place);
    if (spokenWordCount(named) > MAX_SPOKEN_WORDS + NAME_WORD_ALLOWANCE) return text;
    this.lastUsedAt = now;
    return named;
  }

  /**
   * A reply to the driver's question: named on the end when the interval
   * allows and the answer is a real one (`ok`), never on "Say again?" or a
   * no-read.
   */
  public answer(text: string, now: number, ok = true): string {
    if (!this.who || !text || !ok || !this.mayUse(now)) return text;
    if (/\?\s*$/.test(text) || mentionsName(text, this.who)) return text;
    this.lastUsedAt = now;
    return addressLine(text, this.who, 'tail');
  }
}
