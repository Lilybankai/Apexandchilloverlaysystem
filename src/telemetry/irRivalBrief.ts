/**
 * @file src/telemetry/irRivalBrief.ts
 * @module telemetry/irRivalBrief
 *
 * **Who the car ahead / behind is, in iRacing terms.** iRacing publishes every
 * driver's iRating and licence (class + safety rating) in the session YAML, and
 * a driver sizing up a fight wants exactly that: "car behind's a 2.3k,
 * A-licence" says whether to expect a clean pass or a lunge. Carl, 2026-12:
 * "add race engineer on iRacing to mention car in front / car behind iRating
 * and licence grade".
 *
 * Three consumers, one set of words:
 *
 * - **The proactive call** (`irRival`, {@link IrRivalWatch}, owned by
 *   `irEngineerCalls.ts`): the FIRST time a car settles within
 *   {@link RIVAL_GAP_SEC} of the player in class — attacking or defending —
 *   it is named once with its rating. Once per car per session; quiet on lap
 *   one, in the pits and under caution. Its own switch on the Engineer tab.
 * - **The asked-for answers** (`engineerCommands.ts`): "who's ahead" / "car
 *   behind" on iRacing carry the brief every time — the driver asked.
 * - **The cloud summary** (`engineerSummary.ts`): the ahead/behind blocks carry
 *   `iRating`, `iRatingK` and `licence` so a free-form "is he any good?" has
 *   real figures.
 *
 * ## Words for Piper, measured
 * Checked against the bundled voice's phonemes (en_GB-alan-medium, 2026-12-28):
 * "2.3k" reads "two point three kay" — fine as written. A bare "A licence"
 * reads the letter as the ARTICLE ("uh licence"); "A-licence" reads "ay
 * licence". So every class is written hyphenated, and rookies are "rookie".
 *
 * Pure and headless: no audio, no clock beyond what the caller passes.
 */

import { UNKNOWN_VALUE } from './types';
import type { StandingEntry, TelemetryFrame } from './types';

/** A car this close (seconds, either way) is a fight worth naming. */
export const RIVAL_GAP_SEC = 1.2;

/** It must stay that close, the same car, for this long before it is named. */
export const RIVAL_SETTLE_MS = 5000;

/** Seconds after the green before the first call — lap one is chaos, not a rival. */
export const RIVAL_QUIET_AFTER_GREEN_MS = 90_000;

function known(n: number | undefined): n is number {
  return typeof n === 'number' && Number.isFinite(n) && n !== UNKNOWN_VALUE;
}

/**
 * An iRating as the radio says it: thousands to one decimal with a k ("2.3k",
 * "2k" for a round 2000, "10.5k"), and under a thousand the number to the
 * nearest ten ("850"). Null for a missing or zero rating (AI, hidden).
 */
export function speakableIRating(ir: unknown): string | null {
  const n = typeof ir === 'number' ? ir : Number.NaN;
  if (!Number.isFinite(n) || n <= 0) return null;
  if (n < 1000) return String(Math.round(n / 10) * 10);
  const k = Math.round(n / 100) / 10;
  return `${Number.isInteger(k) ? k.toFixed(0) : k.toFixed(1)}k`;
}

/** The iRating in thousands to one decimal — the cloud summary's `iRatingK`. */
export function iRatingThousands(ir: unknown): number | null {
  const n = typeof ir === 'number' ? ir : Number.NaN;
  if (!Number.isFinite(n) || n <= 0) return null;
  return Math.round(n / 100) / 10;
}

/** The licence class letter off iRacing's `LicString` ("A 3.45" → "A"), or ''. */
export function licenceClass(text: unknown): string {
  const m = /^\s*([A-Za-z]+)/.exec(String(text ?? ''));
  return m ? m[1]!.toUpperCase() : '';
}

/**
 * The licence as the radio says it: "A-licence" … "D-licence", "rookie", "pro
 * licence" (iRacing's P / WC). Hyphenated so Piper reads the letter, not the
 * article (see the module note). Null when there is no licence string.
 */
export function speakableLicence(text: unknown): string | null {
  const cls = licenceClass(text);
  if (!cls) return null;
  if (cls === 'R') return 'rookie';
  if (cls === 'P' || cls === 'PWC' || cls === 'WC') return 'pro licence';
  if (/^[A-D]$/.test(cls)) return `${cls}-licence`;
  return null;
}

/**
 * "2.3k, A-licence" — the car's rating and licence for a radio line, either
 * half alone when only one is known, or null when neither is (every sim but
 * iRacing, AI cars, hosted sessions that hide ratings). Under a thousand the
 * bare number says nothing on its own, so it is named: "850 iRating, rookie".
 */
export function rivalBrief(entry: Pick<StandingEntry, 'iRating' | 'license'> | null | undefined): string | null {
  if (!entry) return null;
  const said = speakableIRating(entry.iRating);
  const ir = said && !said.endsWith('k') ? `${said} iRating` : said;
  const lic = speakableLicence(entry.license?.text);
  if (ir && lic) return `${ir}, ${lic}`;
  return ir ?? lic;
}

/** Surname-ish token for radio brevity (the phrasebook's habit). */
export function rivalName(entry: Pick<StandingEntry, 'driverName' | 'carNumber'>): string {
  const name = String(entry.driverName ?? '').trim();
  if (!name) return entry.carNumber ? `car ${entry.carNumber}` : 'the car';
  const parts = name.split(/\s+/);
  return parts[parts.length - 1] ?? name;
}

/** The car `dir` class positions from the player (−1 ahead, +1 behind), or null. */
export function classNeighbourOf(frame: TelemetryFrame, dir: -1 | 1): StandingEntry | null {
  const me = frame.standings.find((e) => e.isPlayer);
  if (!me) return null;
  if (known(me.classPosition) && me.carClass) {
    const want = me.classPosition + dir;
    return frame.standings.find((e) => e.carClass === me.carClass && e.classPosition === want) ?? null;
  }
  if (!known(me.position)) return null;
  const want = me.position + dir;
  return frame.standings.find((e) => e.position === want) ?? null;
}

/**
 * The gap to a class neighbour in seconds: the relative feed's on-track gap
 * when the car is in it (what the driver sees in the mirror), else the
 * difference of the class-leader gaps. Null for a car a lap or more away.
 */
export function rivalGapSec(frame: TelemetryFrame, me: StandingEntry, other: StandingEntry): number | null {
  if (known(me.classLapsBehindExact) && known(other.classLapsBehindExact)) {
    if (Math.abs(me.classLapsBehindExact! - other.classLapsBehindExact!) >= 1) return null;
  }
  const rel = (frame.relative || []).find((r) => r.slotId === other.slotId);
  if (rel && known(rel.relativeGapSec) && rel.relativeGapSec !== 0) return Math.abs(rel.relativeGapSec);
  if (known(me.gapToClassLeaderSec) && known(other.gapToClassLeaderSec)) {
    return Math.abs(me.gapToClassLeaderSec! - other.gapToClassLeaderSec!);
  }
  return null;
}

/** The gates the trigger layer lends this watch. */
export interface IrRivalHost {
  offer(kind: 'irRival', atMs: number, detail: string, facts: Record<string, string | number | boolean>): boolean;
  cooling(kind: 'irRival', atMs: number): boolean;
  /** True when the global gate opens within the coalesce window — offer then, not into a shut gate. */
  gateOpenSoon?(atMs: number): boolean;
  /** True while another candidate is already pending. */
  busy?(): boolean;
}

/**
 * The proactive half: name a NEW class rival once, the first time it settles
 * within {@link RIVAL_GAP_SEC} ahead or behind. "New" is per car per session —
 * a fight that swings back and forth for ten laps is one call, not twenty.
 */
export class IrRivalWatch {
  private enabled = true;
  private named = new Set<number>();
  private candidate: { slotId: number; dir: -1 | 1; sinceMs: number } | null = null;
  private greenAt = 0;
  private prevPhase = '';

  /** The Engineer tab's switch. Off = never offers; the memory is kept. */
  public setEnabled(on: boolean): void {
    this.enabled = on !== false;
    if (!this.enabled) this.candidate = null;
  }

  public isEnabled(): boolean {
    return this.enabled;
  }

  /** Forget the session (a new session key). */
  public reset(): void {
    this.named.clear();
    this.candidate = null;
    this.greenAt = 0;
    this.prevPhase = '';
  }

  /** Has this car been named this session (by the call)? */
  public hasNamed(slotId: number): boolean {
    return this.named.has(slotId);
  }

  /** Advance one frame. A no-op for every sim but iRacing, and outside a race. */
  public detect(frame: TelemetryFrame, now: number, host: IrRivalHost): void {
    if (frame.source !== 'iracing' || frame.session.type !== 'race') {
      this.candidate = null;
      return;
    }
    const phase = String(frame.session.phase);
    if (phase === 'green' && this.prevPhase !== 'green') this.greenAt = now;
    this.prevPhase = phase;
    if (!this.enabled || phase !== 'green' || this.greenAt === 0 || now - this.greenAt < RIVAL_QUIET_AFTER_GREEN_MS) {
      this.candidate = null;
      return;
    }
    // Under an iRacing caution the order is frozen behind the pace car.
    if (frame.iracing?.caution) {
      this.candidate = null;
      return;
    }
    const me = frame.standings.find((e) => e.isPlayer);
    if (!me || me.inPit || !known(me.lapsCompleted) || me.lapsCompleted < 1) {
      this.candidate = null;
      return;
    }

    // The closer of the two unnamed neighbours inside the window.
    let best: { other: StandingEntry; dir: -1 | 1; gap: number } | null = null;
    for (const dir of [-1, 1] as const) {
      const other = classNeighbourOf(frame, dir);
      if (!other || other.isPlayer || other.inPit || this.named.has(other.slotId)) continue;
      if (!rivalBrief(other)) continue;
      const gap = rivalGapSec(frame, me, other);
      if (gap === null || gap > RIVAL_GAP_SEC) continue;
      if (!best || gap < best.gap) best = { other, dir, gap };
    }
    if (!best) {
      this.candidate = null;
      return;
    }
    const c = this.candidate;
    if (!c || c.slotId !== best.other.slotId || c.dir !== best.dir) {
      this.candidate = { slotId: best.other.slotId, dir: best.dir, sinceMs: now };
      return;
    }
    if (now - c.sinceMs < RIVAL_SETTLE_MS) return;
    // Offer only into an open gate: a candidate that sits behind another call
    // and expires there would spend this car's one mention on nothing.
    if (host.cooling('irRival', now)) return;
    if (host.busy?.() || (host.gateOpenSoon && !host.gateOpenSoon(now))) return;

    const other = best.other;
    const where = best.dir === -1 ? 'ahead' : 'behind';
    const brief = rivalBrief(other)!;
    const facts: Record<string, string | number | boolean> = {
      where,
      name: rivalName(other),
      brief,
      gapSec: Math.round(best.gap * 10) / 10,
    };
    if (known(other.iRating) && other.iRating! > 0) facts.iRating = other.iRating!;
    const lic = licenceClass(other.license?.text);
    if (lic) facts.licence = lic;
    if (host.offer('irRival', now, `${where}: ${rivalName(other)} — ${brief}`, facts)) {
      this.named.add(other.slotId);
      this.candidate = null;
    }
  }
}

/**
 * The call's sentence. `where` decides attack or defend; the brief rides
 * every variant. No gap figure (the line may wait for a straight, and a
 * frozen "0.8 seconds" is wrong by then) and no "closing on": the car ahead
 * may be the one that has just passed us.
 */
export function irRivalSentence(f: Readonly<Record<string, string | number | boolean>>, v: number): string | null {
  const brief = typeof f.brief === 'string' && f.brief ? f.brief : null;
  if (!brief) return null;
  const who = typeof f.name === 'string' && f.name ? f.name : 'the car';
  const bank =
    f.where === 'behind'
      ? [
          `${who} is right behind — ${brief}.`,
          `Car behind is ${who}, ${brief}.`,
          `${who} on your gearbox — ${brief}.`,
        ]
      : [
          `${who} just ahead — ${brief}.`,
          `Car ahead is ${who}, ${brief}.`,
          `That's ${who} in front — ${brief}.`,
        ];
  return bank[Math.abs(v) % bank.length]!;
}
