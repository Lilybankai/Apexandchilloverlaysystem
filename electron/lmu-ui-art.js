/**
 * electron/lmu-ui-art.js — pictures out of the driver's own LMU install.
 * -----------------------------------------------------------------------------
 * The Overlays gallery shows each widget over a track, and the track has to be
 * a real one. The art is NOT bundled with Apex: Le Mans Ultimate ships its own
 * menu artwork in `<LMU>\Bin\UI.zip`, and this reads the few pictures the
 * gallery wants straight out of that file on the driver's own disk.
 *
 * UI.zip is a plain zip of ~1.2 GB, so it is never read whole. A zip keeps an
 * index of every entry (the central directory) at its END: read the last few
 * KB to find that index, read the index (a few MB), then read just the bytes of
 * the entries wanted and inflate them. A dozen pictures costs ~30 MB of reads.
 *
 * Deliberately its own small reader rather than a dependency: the zip modules
 * in node_modules (yauzl, extract-zip) arrive with electron-builder and are
 * not shipped in the app.
 *
 * Pure Node — no Electron — so scripts/test-overlay-gallery.js can run it
 * against a zip it writes itself.
 *
 * Entries the gallery uses (as of LMU 1.5):
 *   start/images/tracks/backgrounds/<track>wec.webp  empty-track panoramas
 *   start/assets/Menu_<car>-<hash>.webp             car hero shots
 * Both are 11520×2160 triple-screen panoramas; the centre third is the picture.
 * The `-<hash>` suffix on the car shots changes with every LMU build, so cars
 * are looked up by prefix, never by full name.
 */

'use strict';

const fsp = require('node:fs/promises');
const zlib = require('node:zlib');
const { promisify } = require('node:util');

const inflateRaw = promisify(zlib.inflateRaw);

const SIG_EOCD = 0x06054b50;
const SIG_EOCD64 = 0x06064b50;
const SIG_EOCD64_LOC = 0x07064b50;
const SIG_CEN = 0x02014b50;
const SIG_LOC = 0x04034b50;

/** Largest possible end record: 22 fixed bytes plus a 64 KB comment. */
const EOCD_SEARCH = 22 + 0xffff;

/** Refuse to inflate anything bigger than this — no picture we want is near it. */
const MAX_ENTRY_BYTES = 64 * 1024 * 1024;

async function readAt(fh, pos, len) {
  const buf = Buffer.alloc(len);
  let got = 0;
  while (got < len) {
    const { bytesRead } = await fh.read(buf, got, len - got, pos + got);
    if (!bytesRead) break;
    got += bytesRead;
  }
  if (got !== len) throw new Error('zip: short read');
  return buf;
}

function u64(buf, at) {
  const v = buf.readBigUInt64LE(at);
  if (v > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error('zip: offset too large');
  return Number(v);
}

/**
 * The zip's index: every entry's name → where its bytes are and how they are
 * packed. Handles zip64 (a >4 GB file or >65535 entries), which UI.zip does not
 * need today but a future LMU build could.
 *
 * @returns {Promise<{ size: number, mtimeMs: number, entries: Map<string, {method:number, csize:number, usize:number, offset:number}> }>}
 */
async function readCentralDirectory(file) {
  const fh = await fsp.open(file, 'r');
  try {
    const st = await fh.stat();
    const tailLen = Math.min(st.size, EOCD_SEARCH);
    const tailPos = st.size - tailLen;
    const tail = await readAt(fh, tailPos, tailLen);
    let eocd = -1;
    for (let i = tail.length - 22; i >= 0; i--) {
      if (tail.readUInt32LE(i) === SIG_EOCD) {
        eocd = i;
        break;
      }
    }
    if (eocd < 0) throw new Error('zip: no end-of-central-directory record');
    let count = tail.readUInt16LE(eocd + 10);
    let cdSize = tail.readUInt32LE(eocd + 12);
    let cdOffset = tail.readUInt32LE(eocd + 16);
    if (count === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff) {
      const locAt = eocd - 20;
      if (locAt < 0 || tail.readUInt32LE(locAt) !== SIG_EOCD64_LOC) {
        throw new Error('zip: zip64 locator missing');
      }
      const e64Pos = u64(tail, locAt + 8);
      const e64 = await readAt(fh, e64Pos, 56);
      if (e64.readUInt32LE(0) !== SIG_EOCD64) throw new Error('zip: bad zip64 record');
      count = u64(e64, 32);
      cdSize = u64(e64, 40);
      cdOffset = u64(e64, 48);
    }
    if (cdOffset + cdSize > st.size) throw new Error('zip: central directory out of range');
    const cd = await readAt(fh, cdOffset, cdSize);
    const entries = new Map();
    let p = 0;
    for (let n = 0; n < count && p + 46 <= cd.length; n++) {
      if (cd.readUInt32LE(p) !== SIG_CEN) throw new Error('zip: bad central directory entry');
      const method = cd.readUInt16LE(p + 10);
      let csize = cd.readUInt32LE(p + 20);
      let usize = cd.readUInt32LE(p + 24);
      const nameLen = cd.readUInt16LE(p + 28);
      const extraLen = cd.readUInt16LE(p + 30);
      const commentLen = cd.readUInt16LE(p + 32);
      let offset = cd.readUInt32LE(p + 42);
      // Forward slashes always: LMU's UI.zip is written with Windows
      // separators (`start\assets\…`), which the zip spec does not allow but
      // Windows tools produce anyway.
      const name = cd.toString('utf8', p + 46, p + 46 + nameLen).replace(/\\/g, '/');
      // zip64 extra field: only the values that overflowed are present, in
      // this order.
      if (usize === 0xffffffff || csize === 0xffffffff || offset === 0xffffffff) {
        let x = p + 46 + nameLen;
        const xEnd = x + extraLen;
        while (x + 4 <= xEnd) {
          const id = cd.readUInt16LE(x);
          const len = cd.readUInt16LE(x + 2);
          if (id === 0x0001) {
            let q = x + 4;
            if (usize === 0xffffffff) { usize = u64(cd, q); q += 8; }
            if (csize === 0xffffffff) { csize = u64(cd, q); q += 8; }
            if (offset === 0xffffffff) { offset = u64(cd, q); q += 8; }
            break;
          }
          x += 4 + len;
        }
      }
      entries.set(name, { method, csize, usize, offset });
      p += 46 + nameLen + extraLen + commentLen;
    }
    return { size: st.size, mtimeMs: st.mtimeMs, entries };
  } finally {
    await fh.close();
  }
}

/** One entry's bytes, inflated. Stored (0) and deflated (8) are what zips use. */
async function readEntry(file, entry) {
  if (!entry) throw new Error('zip: no such entry');
  if (entry.usize > MAX_ENTRY_BYTES || entry.csize > MAX_ENTRY_BYTES) {
    throw new Error('zip: entry too large');
  }
  const fh = await fsp.open(file, 'r');
  try {
    const head = await readAt(fh, entry.offset, 30);
    if (head.readUInt32LE(0) !== SIG_LOC) throw new Error('zip: bad local header');
    const dataAt = entry.offset + 30 + head.readUInt16LE(26) + head.readUInt16LE(28);
    const raw = await readAt(fh, dataAt, entry.csize);
    if (entry.method === 0) return raw;
    if (entry.method === 8) {
      const out = await inflateRaw(raw);
      if (entry.usize && out.length !== entry.usize) throw new Error('zip: size mismatch');
      return out;
    }
    throw new Error(`zip: unsupported method ${entry.method}`);
  } finally {
    await fh.close();
  }
}

/**
 * A gallery picture's name → the zip entry that holds it.
 *   'track:lemanswec'      start/images/tracks/backgrounds/lemanswec.webp
 *   'car:Corvette_Z06'     the first start/assets/Menu_Corvette_Z06*.webp
 * Null when this build of LMU does not carry it.
 */
function findArtEntry(entries, spec) {
  const m = /^(track|car):([A-Za-z0-9_]+)$/.exec(String(spec || ''));
  if (!m) return null;
  if (m[1] === 'track') {
    const name = `start/images/tracks/backgrounds/${m[2]}.webp`;
    return entries.has(name) ? name : null;
  }
  const prefix = `start/assets/Menu_${m[2]}`;
  let best = null;
  for (const name of entries.keys()) {
    if (name.startsWith(prefix) && name.endsWith('.webp') && name.indexOf('/', prefix.length) < 0) {
      // Shortest wins: 'Menu_McLaren_720S' must not pick '..._720S_LMGT3_2Wide'
      // over '..._720S_Wide' at random — and it is stable across builds.
      if (!best || name.length < best.length) best = name;
    }
  }
  return best;
}

/** The zip's identity for cache keys: a patched LMU replaces UI.zip. */
function zipSignature(dir) {
  return `${dir.size}-${Math.round(dir.mtimeMs)}`;
}

module.exports = { readCentralDirectory, readEntry, findArtEntry, zipSignature };
