/**
 * @file src/telemetry/iracing/irText.ts
 * @module telemetry/iracing/irText
 *
 * Turning iRacing's session-info bytes into text, and mending text that was
 * turned into the wrong text before this existed.
 *
 * ## Why not just Windows-1252
 * The YAML header says `ISO_8859_1` and pyirsdk decodes cp1252, which was
 * right for years. It is not any more: current builds write **UTF-8** for at
 * least the track names. Read as cp1252, the two bytes of "ü" (C3 BC) became
 * "Ã¼", and Carl's lap log, race log and the iRacing leaderboard all carried
 * "Hockenheimring Baden-WÃ¼rttemberg" and "AutÃ³dromo JosÃ© Carlos Pace"
 * (Interlagos, 2026-12-28). Driver and team names may still arrive as single
 * cp1252 bytes from older entries, so neither decoder alone is right for every
 * string in one document.
 *
 * {@link decodeIrText} reads valid UTF-8 as UTF-8 (the fast native path when
 * the whole buffer is valid) and any byte that does not start a valid UTF-8
 * sequence as Windows-1252. A cp1252 accent is almost never followed by the
 * continuation bytes UTF-8 needs ("ó" = F3 then a letter is invalid), so a
 * mixed document comes out right both ways.
 *
 * {@link repairMojibake} undoes the old mistake on text already stored: it
 * re-encodes a string as the cp1252 bytes it was decoded from and decodes those
 * again the way above. Text that is not mojibake comes back unchanged.
 */

/** The 128 high cp1252 characters, by byte - 0x80 (undefined bytes keep their C1 code point). */
const CP1252_HIGH: string[] = (() => {
  const out: string[] = [];
  let dec: { decode(b: Uint8Array): string } | null = null;
  try {
    dec = new TextDecoder('windows-1252');
  } catch {
    dec = null;
  }
  for (let b = 0x80; b <= 0xff; b++) out.push(dec ? dec.decode(Uint8Array.of(b)) : String.fromCharCode(b));
  return out;
})();

/** cp1252 character → byte, for the characters above 0x7f. */
const CP1252_BYTE: Map<string, number> = (() => {
  const m = new Map<string, number>();
  CP1252_HIGH.forEach((ch, i) => m.set(ch, 0x80 + i));
  // The five undefined bytes: a decoder that kept them as C1 code points.
  for (const b of [0x81, 0x8d, 0x8f, 0x90, 0x9d]) m.set(String.fromCharCode(b), b);
  return m;
})();

let utf8Strict: { decode(b: Uint8Array): string } | null | undefined;

/** The length of the valid UTF-8 sequence starting at `i`, or 0 when there is none. */
function utf8SeqLen(b: Uint8Array, i: number): number {
  const at = (k: number): number => b[i + k] ?? 0;
  const c = at(0);
  const cont = (k: number) => i + k < b.length && (at(k) & 0xc0) === 0x80;
  if (c >= 0xc2 && c <= 0xdf) return cont(1) ? 2 : 0;
  if (c >= 0xe0 && c <= 0xef) {
    if (!cont(1) || !cont(2)) return 0;
    const c1 = at(1);
    if (c === 0xe0 && c1 < 0xa0) return 0; // overlong
    if (c === 0xed && c1 > 0x9f) return 0; // surrogates
    return 3;
  }
  if (c >= 0xf0 && c <= 0xf4) {
    if (!cont(1) || !cont(2) || !cont(3)) return 0;
    const c1 = at(1);
    if (c === 0xf0 && c1 < 0x90) return 0;
    if (c === 0xf4 && c1 > 0x8f) return 0;
    return 4;
  }
  return 0;
}

/** Byte by byte: UTF-8 where a valid sequence starts, cp1252 otherwise. */
function decodeMixed(b: Uint8Array): string {
  const parts: string[] = [];
  let run = '';
  const at = (k: number): number => b[k] ?? 0;
  for (let i = 0; i < b.length; ) {
    const c = at(i);
    if (c < 0x80) {
      run += String.fromCharCode(c);
      i++;
    } else {
      const n = utf8SeqLen(b, i);
      if (n === 2) run += String.fromCharCode(((c & 0x1f) << 6) | (at(i + 1) & 0x3f));
      else if (n === 3) run += String.fromCharCode(((c & 0x0f) << 12) | ((at(i + 1) & 0x3f) << 6) | (at(i + 2) & 0x3f));
      else if (n === 4)
        run += String.fromCodePoint(
          ((c & 0x07) << 18) | ((at(i + 1) & 0x3f) << 12) | ((at(i + 2) & 0x3f) << 6) | (at(i + 3) & 0x3f),
        );
      else run += CP1252_HIGH[c - 0x80] ?? '';
      i += n || 1;
    }
    if (run.length >= 4096) {
      parts.push(run);
      run = '';
    }
  }
  parts.push(run);
  return parts.join('');
}

/**
 * iRacing text bytes → string: UTF-8 where the bytes are UTF-8, Windows-1252
 * where they are not. Never throws.
 */
export function decodeIrText(bytes: Uint8Array): string {
  if (utf8Strict === undefined) {
    try {
      utf8Strict = new TextDecoder('utf-8', { fatal: true });
    } catch {
      utf8Strict = null;
    }
  }
  if (utf8Strict) {
    try {
      return utf8Strict.decode(bytes);
    } catch {
      /* not all UTF-8: byte by byte below */
    }
  }
  return decodeMixed(bytes);
}

/** A cp1252 reading of a UTF-8 lead byte followed by a continuation byte: the mark of mojibake. */
const MOJIBAKE_HINT = /[\u00c2-\u00f4][\u0080-\u00bf\u0152\u0153\u0160\u0161\u0178\u017d\u017e\u0192\u02c6\u02dc\u2013\u2014\u2018-\u201e\u2020-\u2022\u2026\u2030\u2039\u203a\u20ac\u2122]/;

/**
 * Undo a UTF-8-read-as-cp1252 mistake in stored text ("WÃ¼rttemberg" →
 * "Württemberg"). Anything else comes back as it was. Cheap on ASCII.
 */
export function repairMojibake(s: string): string {
  if (typeof s !== 'string' || !MOJIBAKE_HINT.test(s)) return s;
  const bytes = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) {
    const code = s.charCodeAt(i);
    if (code < 0x80) bytes[i] = code;
    else {
      const b = CP1252_BYTE.get(s.charAt(i));
      if (b === undefined) return s; // a character cp1252 has no byte for: not ours to touch
      bytes[i] = b;
    }
  }
  const fixed = decodeMixed(bytes);
  return fixed;
}
