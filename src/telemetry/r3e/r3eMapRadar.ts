/**
 * @file src/telemetry/r3e/r3eMapRadar.ts
 * @module telemetry/r3e/r3eMapRadar
 *
 * Track map + radar for **RaceRoom**, from the world positions `$R3E`
 * publishes for every car (see docs/r3e-plan.md §1a).
 *
 * ## Why this is the LMU path, not the iRacing one
 * iRacing publishes no position for any car, so its map is dead-reckoned and
 * its radar is a lap-distance spotter (`iracing/positionIntegrator.ts`,
 * `iracing/radar.ts`). RaceRoom publishes a real world position for EVERY car
 * (`all_drivers_data_1[i].position`, within ~0.5 m of the player's own
 * `car_cg_location`), so both blocks go through the generic code LMU uses:
 * {@link TrackMapBuilder} learns the outline from the driven car's positions
 * against its lap distance, every car is placed by its own world position (and
 * by lap fraction as the fallback, exactly as LMU sends both), and the radar is
 * the shared {@link buildRadar} projection.
 *
 * ## Axes — verified, not assumed (2026-12-08 capture, Imola GP, layout 1850)
 * The track-map widget draws world X to the right and world Z UP the screen
 * (`trackmap.js` viewU/viewV), i.e. it reads the world as LMU's left-handed
 * gMotor frame seen from above. RaceRoom's world fed in RAW lands the same way:
 *   - the driven line at Imola runs ANTICLOCKWISE in that view (shoelace > 0),
 *     which is the real circuit's direction;
 *   - a similarity fit of one driven lap onto RaceRoom's own layout outline
 *     (`TrackLayout:1850:map.svg`) needs 0.07° of rotation and leaves 2 px RMS
 *     as-is, against 224 px RMS mirrored.
 * So no axis is flipped: a flip here would be the "mirrored map" trap.
 *
 * Heading: `orientation.y` (yaw) points the car along `(-sin yaw, -cos yaw)`
 * in world x/z — measured against the world velocity over a whole stint
 * (median 0.4° error, every other sign/axis combination ≥ 48°). That forward
 * vector is turned into an orientation matrix with {@link headingOri}, the
 * same helper the simulator uses, so the radar's left/right comes out of the
 * one projection every sim shares (right = up × forward in this frame, which
 * is screen-right on the map — the frame the map check above verified).
 *
 * ## Ghosts
 * Leaderboard Challenge races the player against their own ghost: `user_id
 * -1`, speed 0, the player's name. It is not a car — it is never put on the
 * map and never on the radar.
 *
 * Pure apart from the track-map file the builder caches once per circuit (the
 * same write LMU and iRacing do; injectable directory for tests).
 */

import { isFasterClass, normalizeClassFor } from '../carClass';
import { buildRadar, headingOri, type RadarCar } from '../radar';
import { TrackMapBuilder, trackKey, trackMapDir } from '../trackMap';
import type { RadarBlip, TrackMapCar, TrackMapState } from '../types';
import type {
  R3eDriverView,
  R3eMapRadarInput,
  R3eMapRadarModule,
  R3eMapRadarOutput,
} from './contract';

/** Options — the map cache directory, injectable so tests never touch `$HOME`. */
export interface R3eMapRadarOptions {
  /** Where learned circuits are cached; defaults to `~/.apex-overlay/tracks`. */
  trackMapDir?: string;
}

/**
 * The name the map is learned under: `r3e-<layoutId>`. The layout, never the
 * venue — RaceRoom boards, laps and maps are all per LAYOUT (docs/r3e-plan.md
 * §0) — and prefixed so an R3E circuit can never load an LMU map of a venue
 * with the same name. {@link trackKey} appends the length, so the stored key is
 * `r3e-<layoutId>-<length rounded to 10 m>`; {@link r3eMapKey} is that key.
 */
export function r3eMapName(layoutId: number): string {
  return `r3e-${layoutId}`;
}

/** The track-map key for a RaceRoom layout (what `lapDetail.mapKeyForLap` rebuilds). */
export function r3eMapKey(layoutId: number, layoutLengthM: number): string {
  return trackKey(r3eMapName(layoutId), undefined, layoutLengthM);
}

/**
 * World forward direction on the ground plane (x, z) for a RaceRoom yaw.
 * See the module note for how the convention was measured.
 */
export function r3eForward(yaw: number): { x: number; z: number } {
  return { x: -Math.sin(yaw), z: -Math.cos(yaw) };
}

/** Leaderboard Challenge's ghost car — never drawn. */
export function isR3eGhost(d: Pick<R3eDriverView, 'userId' | 'isPlayer'>): boolean {
  return !d.isPlayer && d.userId === -1;
}

/**
 * Longitudinal margin (m) added to the two cars' half-lengths for the radar's
 * "alongside" test: overlapping, or within a metre of it, nose to tail.
 */
const ALONGSIDE_MARGIN_M = 1;
/** Car dimensions outside this are a torn read; fall back to the generic test. */
const MIN_CAR_LEN_M = 2;
const MAX_CAR_LEN_M = 8;

const fin = (v: number): boolean => typeof v === 'number' && Number.isFinite(v);
const round2 = (v: number): number => Math.round(v * 100) / 100;

/** A world position that could be a car on a circuit (not a torn read, not an unspawned slot). */
function placeable(d: Pick<R3eDriverView, 'x' | 'y' | 'z'>): boolean {
  if (!fin(d.x) || !fin(d.y) || !fin(d.z)) return false;
  if (Math.abs(d.x) > 1e5 || Math.abs(d.z) > 1e5) return false;
  return !(d.x === 0 && d.y === 0 && d.z === 0);
}

export class R3eMapRadar implements R3eMapRadarModule {
  private readonly dir: string;
  private builder: TrackMapBuilder;

  public constructor(opts: R3eMapRadarOptions = {}) {
    this.dir = opts.trackMapDir ?? trackMapDir();
    this.builder = new TrackMapBuilder(this.dir);
  }

  public update(input: R3eMapRadarInput): R3eMapRadarOutput {
    try {
      return this.build(input);
    } catch {
      // A map or radar that cannot be built is two empty widgets, never a
      // telemetry loop that dies.
      return {};
    }
  }

  /** Forget the circuit being learned (a shape already on disk reloads next frame). */
  public reset(): void {
    this.builder = new TrackMapBuilder(this.dir);
  }

  private build(input: R3eMapRadarInput): R3eMapRadarOutput {
    const { session, drivers } = input;
    const L = session.layoutLength;
    if (session.inMenus || !(L > 0) || !fin(session.layoutId) || session.layoutId < 0) return {};

    // The driven car teaches the builder; a replay or a spectated car never
    // does (the contract only hands `player` over when this PC is driving).
    const player = input.player && !session.inReplay ? input.player : undefined;
    const status = this.builder.update({
      trackName: r3eMapName(session.layoutId),
      lengthM: L,
      lapDistM: player && fin(player.lapDistance) ? player.lapDistance : -1,
      pos: player && placeable(player) ? { x: player.x, y: player.y, z: player.z } : null,
      inPit: player ? player.inPitlane : true,
    });

    const cars: TrackMapCar[] = [];
    for (const d of drivers) {
      if (isR3eGhost(d)) continue;
      const car: TrackMapCar = { slotId: d.slotId, inPit: !!d.inPitlane, isPlayer: !!d.isPlayer };
      if (placeable(d)) {
        car.x = round2(d.x);
        car.y = round2(d.y);
        car.z = round2(d.z);
      }
      if (fin(d.lapFraction) && d.lapFraction >= 0 && d.lapFraction <= 1) {
        car.lapFraction = Math.round(d.lapFraction * 10000) / 10000;
      }
      // A slot with neither placement would be a dot on the start line.
      if (car.x !== undefined || car.lapFraction !== undefined) cars.push(car);
    }

    let trackMap: TrackMapState | undefined;
    if (cars.length || status.ready) {
      trackMap = {
        key: status.key,
        revision: status.revision,
        ready: status.ready,
        progress: Math.round(status.progress * 1000) / 1000,
        ...(status.relearning ? { relearning: true } : {}),
        ...(session.sectorLines && session.sectorLines.length ? { sectors: session.sectorLines } : {}),
        cars,
      };
    }

    const radar = player ? this.radar(player, drivers) : undefined;
    return { ...(trackMap ? { trackMap } : {}), ...(radar ? { radar } : {}) };
  }

  /** Car-relative blips for the driven car, or `undefined` when the block fails its guards. */
  private radar(player: R3eDriverView, drivers: R3eDriverView[]): RadarBlip[] | undefined {
    if (!placeable(player) || !fin(player.yaw)) return undefined;
    const ori = headingOri(r3eForward(player.yaw));
    if (!ori) return undefined;
    const playerClass = normalizeClassFor('r3e', player.className);
    const bySlot = new Map<number, R3eDriverView>();
    const cars: RadarCar[] = [];
    for (const d of drivers) {
      if (d.isPlayer || d.slotId === player.slotId || isR3eGhost(d) || !placeable(d)) continue;
      bySlot.set(d.slotId, d);
      const carClass = normalizeClassFor('r3e', d.className);
      const car: RadarCar = { slotId: d.slotId, pos: { x: d.x, y: d.y, z: d.z } };
      if (carClass) car.carClass = carClass;
      if (d.carNumber > 0) car.carNumber = String(d.carNumber);
      // Only LMU's categories are ranked (carClass.ts); RaceRoom's class names
      // are unknown to it, so this stays false rather than guessing.
      if (isFasterClass(carClass, playerClass)) car.isFasterClass = true;
      else if (isFasterClass(playerClass, carClass)) car.slowerClass = true;
      const down = (player.completedLaps | 0) - (d.completedLaps | 0);
      if (down >= 1) car.lapsDown = down;
      cars.push(car);
    }
    const blips = buildRadar({ playerPos: { x: player.x, y: player.y, z: player.z }, ori, cars });
    if (!blips) return undefined;
    // Footprints: RaceRoom publishes each car's length, so "alongside" is the
    // two bodies actually overlapping (plus a metre) rather than the generic
    // fixed window — a Super Touring car is 1.5 m shorter than a GT3.
    const lp = player.carLength;
    for (const b of blips) {
      const lo = bySlot.get(b.slotId)?.carLength;
      if (fin(lp) && fin(lo as number) && lp >= MIN_CAR_LEN_M && lp <= MAX_CAR_LEN_M) {
        const l2 = lo as number;
        if (l2 >= MIN_CAR_LEN_M && l2 <= MAX_CAR_LEN_M) {
          b.alongside = Math.abs(b.longitudinalM) <= (lp + l2) / 2 + ALONGSIDE_MARGIN_M;
        }
      }
    }
    return blips;
  }
}
