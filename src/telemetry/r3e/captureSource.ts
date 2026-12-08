/**
 * @file src/telemetry/r3e/captureSource.ts
 * @module telemetry/r3e/captureSource
 *
 * Replays a recorded RaceRoom session through the {@link R3eSource} interface,
 * so the provider can be tested (and demoed) with no sim running.
 *
 * ## Capture format (the probe's `capture.js`, 2026-12-08)
 * Repeated records `[u32 len][f64 wallMs][body][tail]`, little-endian:
 * - `body` = bytes `0 .. all_drivers_offset + 4 + num_cars × driver_data_size`
 *   of `r3e_shared` — the header, the player block, and only the occupied
 *   driver slots;
 * - `tail` = the 28 bytes after the 128-entry driver array (v3.6's
 *   start-procedure fields, at {@link R3E_TAIL_OFFSET}).
 * `len` covers body + tail. Each record is rebuilt into a full zero-padded
 * 44,024-byte struct, exactly what the live reader hands the provider.
 *
 * A file that is ONE raw snapshot (45,056 or 44,024 bytes starting with
 * version 3) is accepted as a single-frame capture. A `.gz` file is gunzipped
 * first (fixtures are committed compressed).
 *
 * Test-only: reading is synchronous and the whole file is held in memory.
 */

import * as fs from 'node:fs';
import * as zlib from 'node:zlib';
import { R3E_SHARED_SIZE, R3E_TAIL_OFFSET, R3E_TAIL_SIZE } from './r3eLayout';
import type { R3eSource } from './r3eMem';

/** One record's location in the file. */
interface Rec {
  wallMs: number;
  /** Byte offset of the record's payload (after the 12-byte header). */
  at: number;
  /** Payload length (body + tail). */
  len: number;
}

/** Split a capture into records; a raw single snapshot becomes one record. */
export function indexCapture(data: Buffer): Rec[] {
  if (
    (data.length === R3E_SHARED_SIZE || data.length === 45056) &&
    data.readInt32LE(0) === 3 &&
    data.readInt32LE(12) > 0
  ) {
    return [{ wallMs: 0, at: 0, len: data.length }];
  }
  const out: Rec[] = [];
  for (let o = 0; o + 12 <= data.length; ) {
    const len = data.readUInt32LE(o);
    const wallMs = data.readDoubleLE(o + 4);
    if (len < 16 || o + 12 + len > data.length) break; // a record cut short by a live writer
    out.push({ wallMs, at: o + 12, len });
    o += 12 + len;
  }
  return out;
}

/** Rebuild one record into `dst` (a full, zero-padded `r3e_shared`). */
export function rebuildRecord(data: Buffer, rec: Rec, dst: Buffer): void {
  dst.fill(0);
  const payload = data.subarray(rec.at, rec.at + rec.len);
  if (rec.at === 0 && rec.len >= R3E_SHARED_SIZE) {
    payload.copy(dst, 0, 0, Math.min(payload.length, dst.length));
    return;
  }
  const bodyLen = rec.len - R3E_TAIL_SIZE;
  const driversAt = payload.length >= 12 ? payload.readInt32LE(8) + 4 : 0;
  const driverSize = payload.length >= 16 ? payload.readInt32LE(12) : 0;
  const shaped = driverSize > 0 && bodyLen >= driversAt && (bodyLen - driversAt) % driverSize === 0;
  if (shaped) {
    payload.copy(dst, 0, 0, Math.min(bodyLen, dst.length));
    payload.copy(dst, R3E_TAIL_OFFSET, bodyLen, rec.len);
  } else {
    // An older record without the tail: body only.
    payload.copy(dst, 0, 0, Math.min(payload.length, dst.length));
  }
}

/**
 * A recorded capture as an {@link R3eSource}. Each {@link read} advances one
 * record; {@link done} says when it is exhausted (reads then return `null`).
 */
export class R3eCaptureSource implements R3eSource {
  private readonly data: Buffer;
  private readonly recs: Rec[];
  private readonly buf = Buffer.alloc(R3E_SHARED_SIZE);
  private i = -1;
  private opened = false;

  /** @param fileOrData a capture path (`.bin` / `.bin.gz`), or its bytes. */
  public constructor(fileOrData: string | Buffer) {
    let raw = typeof fileOrData === 'string' ? fs.readFileSync(fileOrData) : fileOrData;
    if (raw.length > 2 && raw[0] === 0x1f && raw[1] === 0x8b) raw = zlib.gunzipSync(raw);
    this.data = raw;
    this.recs = indexCapture(raw);
  }

  /** Number of records. */
  public get length(): number {
    return this.recs.length;
  }

  /** Index of the record the last {@link read} returned (-1 before the first). */
  public get index(): number {
    return this.i;
  }

  /** Wall-clock ms the current record was captured at (0 for a raw snapshot). */
  public get wallMs(): number {
    return this.recs[this.i]?.wallMs ?? 0;
  }

  /** Wall-clock ms of record `n`. */
  public wallMsAt(n: number): number {
    return this.recs[n]?.wallMs ?? 0;
  }

  /** Whether every record has been read. */
  public done(): boolean {
    return this.i >= this.recs.length - 1;
  }

  /** Position the cursor so the next read returns record `n`. */
  public seek(n: number): void {
    this.i = Math.max(-1, Math.min(this.recs.length - 1, n - 1));
  }

  /** Record `n` rebuilt into a fresh buffer, without moving the cursor. */
  public recordAt(n: number): Buffer | null {
    const rec = this.recs[n];
    if (!rec) return null;
    const out = Buffer.alloc(R3E_SHARED_SIZE);
    rebuildRecord(this.data, rec, out);
    return out;
  }

  public open(): boolean {
    this.opened = this.recs.length > 0;
    return this.opened;
  }

  public close(): void {
    this.opened = false;
  }

  public isOpen(): boolean {
    return this.opened;
  }

  public read(): Buffer | null {
    if (!this.opened || this.i >= this.recs.length - 1) return null;
    this.i++;
    rebuildRecord(this.data, this.recs[this.i] as Rec, this.buf);
    return this.buf;
  }
}
