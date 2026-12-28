'use strict';

/**
 * changelog.js — reads CHANGELOG.md and turns it into something the control
 * panel can draw.
 *
 * The release notes already exist, hand-written, in CHANGELOG.md at the repo
 * root. Rather than keep a second copy for the app (which would drift, and
 * would need a network round-trip to read), the file itself is shipped inside
 * the package and parsed here. That means "what's new" works offline, appears
 * the instant the updated app opens, and can never disagree with the release.
 *
 * The markdown is parsed to a block tree in the MAIN process on purpose: the
 * renderer runs under a strict CSP with no markdown library, and building the
 * DOM from typed blocks means no HTML string ever crosses the IPC boundary.
 *
 * Only the subset of markdown this changelog actually uses is supported —
 * `###` headings, bullet lists (nested one level), paragraphs, and inline
 * bold / code / links. There are no code fences or tables in the file, and a
 * line that isn't recognised falls through as plain text rather than vanishing.
 */

const fs = require('node:fs');
const path = require('node:path');

/** `## 0.55.0 — 2026-08-03`, with the date optional (the oldest entries lack one). */
const VERSION_HEADING = /^##\s+v?(\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?)\s*(?:[—–-]\s*(.*))?$/;

/* -------------------------------------------------------------------------- */
/*  Version comparison                                                         */
/* -------------------------------------------------------------------------- */

/** Split `1.2.3-beta.1` into numeric parts plus the prerelease tag. */
function splitVersion(v) {
  const m = /^v?(\d+)\.(\d+)\.(\d+)(?:[-+]([0-9A-Za-z.-]+))?$/.exec(String(v || '').trim());
  if (!m) return null;
  return { major: +m[1], minor: +m[2], patch: +m[3], pre: m[4] || '' };
}

/**
 * Compare two prerelease tags — `beta.9` against `beta.10` — the way semver
 * does: dot-separated identifiers, left to right, NUMERIC ones compared as
 * numbers and everything else as text, with a number sorting below a word.
 *
 * The whole tag used to be one string compare, and that is right for exactly as
 * long as a beta series stays in single digits: `"beta.10" < "beta.9"` is true
 * of strings and false of releases. It shipped that way until 0.64.0-beta.10,
 * where it put the newest entry second in the file and — the part that actually
 * costs something — made `entriesSince` drop it, so the first driver to update
 * from beta.9 would have got a What's New panel with nothing in it.
 */
function comparePre(a, b) {
  const A = a.split('.');
  const B = b.split('.');
  for (let i = 0; i < Math.max(A.length, B.length); i += 1) {
    // A tag that has run out of identifiers is the smaller one: beta < beta.1.
    if (A[i] === undefined) return -1;
    if (B[i] === undefined) return 1;
    if (A[i] === B[i]) continue;
    const na = /^\d+$/.test(A[i]) ? +A[i] : null;
    const nb = /^\d+$/.test(B[i]) ? +B[i] : null;
    if (na !== null && nb !== null) return na < nb ? -1 : 1;
    // Mixed kinds: semver says numeric identifiers always sort below textual
    // ones, so `1.0.0-1` comes before `1.0.0-alpha`.
    if (na !== null) return -1;
    if (nb !== null) return 1;
    return A[i] < B[i] ? -1 : 1;
  }
  return 0;
}

/**
 * Compare two semver-ish strings: -1 / 0 / 1. A prerelease sorts BEFORE its
 * release (0.9.0-rc.1 < 0.9.0), which is what electron-updater does too.
 * Unparseable input sorts last so a malformed heading can never be mistaken
 * for the newest release.
 */
function compareVersions(a, b) {
  const A = splitVersion(a);
  const B = splitVersion(b);
  if (!A && !B) return 0;
  if (!A) return -1;
  if (!B) return 1;
  for (const k of ['major', 'minor', 'patch']) {
    if (A[k] !== B[k]) return A[k] < B[k] ? -1 : 1;
  }
  if (A.pre === B.pre) return 0;
  if (!A.pre) return 1; // release beats its own prerelease
  if (!B.pre) return -1;
  return comparePre(A.pre, B.pre);
}

/* -------------------------------------------------------------------------- */
/*  Inline markdown                                                            */
/* -------------------------------------------------------------------------- */

/**
 * Split one line of prose into typed spans: `**bold**`, `*italic*`,
 * `` `code` ``, `[text](url)` and plain text. Returns `[{ t, s, href? }]`.
 */
function parseInline(text) {
  const spans = [];
  const src = String(text);
  // One pass, one regex — whichever construct starts first wins, so a `code`
  // span containing asterisks is not mangled by the bold rule and vice versa.
  // Bold is listed before italic so `**x**` is never read as two italics.
  const re = /\*\*([\s\S]+?)\*\*|\*([^*\n]+)\*|`([^`]+)`|\[([^\]]+)\]\(([^)\s]+)\)/g;
  let last = 0;
  let m;
  while ((m = re.exec(src)) !== null) {
    if (m.index > last) spans.push({ t: 'text', s: src.slice(last, m.index) });
    if (m[1] !== undefined) spans.push({ t: 'b', s: m[1] });
    else if (m[2] !== undefined) spans.push({ t: 'i', s: m[2] });
    else if (m[3] !== undefined) spans.push({ t: 'code', s: m[3] });
    else spans.push({ t: 'link', s: m[4], href: m[5] });
    last = m.index + m[0].length;
  }
  if (last < src.length) spans.push({ t: 'text', s: src.slice(last) });
  return spans.length ? spans : [{ t: 'text', s: '' }];
}

/* -------------------------------------------------------------------------- */
/*  Block markdown                                                             */
/* -------------------------------------------------------------------------- */

/** Leading-space count, tabs counted as two (the file uses spaces throughout). */
function indentOf(line) {
  const m = /^[ \t]*/.exec(line)[0];
  let n = 0;
  for (const ch of m) n += ch === '\t' ? 2 : 1;
  return n;
}

const BULLET = /^[-*]\s+/;

/**
 * Parse a run of lines into blocks:
 *   { type: 'heading', text }
 *   { type: 'para',   spans }
 *   { type: 'item',   body: [blocks] }   ← a bullet; its body can hold
 *                                          paragraphs and nested items
 *
 * A bullet owns every following line indented at least two spaces (its
 * continuation paragraphs and sub-bullets), which is dedented and parsed
 * recursively. That is how the long multi-paragraph entries in this changelog
 * are written, so it has to be the default rather than a special case.
 */
function parseBlocks(lines) {
  const blocks = [];
  let paragraph = [];

  const flushParagraph = () => {
    if (!paragraph.length) return;
    blocks.push({ type: 'para', spans: parseInline(paragraph.join(' ').trim()) });
    paragraph = [];
  };

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const trimmed = line.trim();

    if (!trimmed) {
      flushParagraph();
      continue;
    }

    // A sims marker (SIM_MARK below) is its own block, never part of the
    // paragraph above it, so tagSims can find it and take it out.
    if (SIM_MARK.test(trimmed)) {
      flushParagraph();
      blocks.push({ type: 'para', spans: [{ t: 'text', s: trimmed }] });
      continue;
    }

    if (/^#{3,6}\s+/.test(trimmed)) {
      flushParagraph();
      blocks.push({ type: 'heading', text: trimmed.replace(/^#{3,6}\s+/, '') });
      continue;
    }

    if (indentOf(line) === 0 && BULLET.test(trimmed)) {
      flushParagraph();
      // Gather this bullet's own text plus everything indented beneath it.
      const owned = [trimmed.replace(BULLET, '')];
      let j = i + 1;
      for (; j < lines.length; j += 1) {
        const next = lines[j];
        if (!next.trim()) {
          // A blank line only ends the bullet if what follows is un-indented.
          const after = lines[j + 1];
          if (after === undefined || (after.trim() && indentOf(after) === 0)) break;
          owned.push('');
          continue;
        }
        if (indentOf(next) < 2) break;
        owned.push(next.slice(2));
      }
      i = j - 1;
      blocks.push({ type: 'item', body: parseBlocks(owned) });
      continue;
    }

    paragraph.push(trimmed);
  }

  flushParagraph();
  return blocks;
}

/* -------------------------------------------------------------------------- */
/*  Whole-file parsing                                                         */
/* -------------------------------------------------------------------------- */

/**
 * The marker that makes a release INTERNAL: an HTML comment on its own line,
 * anywhere in the entry's body.
 *
 *     ## 0.99.11 — 2026-09-16
 *     <!-- internal -->
 *
 * An internal release is one whose changes no driver can see — admin-only work,
 * a backend migration, tooling. It still gets a full entry, because the repo and
 * the GitHub release page are the record of what shipped and a version with no
 * section is a hole in that record (and would fail check-changelog.js, which is
 * the point of that gate). What it does NOT get is the What's New panel: showing
 * every driver a popup about a tab they cannot open is a notification with
 * nothing in it for them.
 *
 * An HTML comment rather than a field in the heading, because the heading is
 * matched by three release scripts and by this parser, and widening that shape
 * is how those four quietly stop agreeing.
 */
const INTERNAL_MARK = /^<!--\s*internal\s*-->$/i;

/**
 * Parse CHANGELOG.md into `[{ version, date, internal, blocks }]`, newest first
 * (the order the file is written in is preserved, not re-sorted — the file is
 * the record). Anything above the first version heading is ignored.
 */
function parseChangelog(text) {
  const lines = String(text || '').split(/\r?\n/);
  const entries = [];
  let current = null;
  let buffer = [];

  const flush = () => {
    if (current) {
      // The marker is consumed here rather than left in the body: it is
      // metadata about the entry, and a renderer that met it as a block would
      // have to know to drop it.
      current.internal = buffer.some((l) => INTERNAL_MARK.test(l.trim()));
      current.blocks = tagSims(parseBlocks(buffer.filter((l) => !INTERNAL_MARK.test(l.trim()))));
      entries.push(current);
    }
    buffer = [];
  };

  for (const line of lines) {
    const m = VERSION_HEADING.exec(line.trim());
    if (m) {
      flush();
      current = { version: m[1], date: (m[2] || '').trim(), internal: false, blocks: [] };
      continue;
    }
    if (current) buffer.push(line);
  }
  flush();
  return entries;
}

/* -------------------------------------------------------------------------- */
/*  Which sim a change is for                                                  */
/* -------------------------------------------------------------------------- */

/**
 * The notes cover three sims now, and a driver who only races Le Mans Ultimate
 * should not have to read past a run of iRacing changes to find theirs (a
 * tester, 2026-12-28: "people only using LMU not having to look through
 * iRacing ones"). So each top-level bullet may carry `sims`: the sims it is
 * about. The What's New sheet folds away bullets for other sims behind a
 * "Show" line, and the launch popup does not open at all for an update that
 * has nothing for the sim being driven.
 *
 * Two ways a bullet gets `sims`:
 *
 *   1. A marker line inside the bullet — the explicit, authoritative way:
 *
 *        - **The iRacing Pit panel …** text …
 *          <!-- sims: iracing -->
 *
 *      Any of lmu / iracing / r3e, space- or comma-separated; `all` marks a
 *      bullet as for everyone, whatever its title says.
 *
 *   2. Otherwise, its bold title names exactly one sim ("**Damage on
 *      iRacing.**", "**Buttons for the iRacing pit menu.**"). The title, not
 *      the body: an iRacing note often says how it compares with LMU ("the
 *      buttons you bind for Le Mans Ultimate now work the iRacing Pit panel
 *      too") and is still an iRacing note. A title naming two sims, or listing
 *      several things ("Radar zoom, MFD auto-fade, iRacing pit commands and the
 *      sponsor strip"), is not read as one sim's. Anything unsure is left for
 *      everyone: a note shown to a driver it does not concern costs one line
 *      of reading, a note hidden from the driver it does concern costs them
 *      the change — and a hidden one is still one click away.
 */
const SIM_MARK = /^<!--\s*sims?\s*:\s*([a-z0-9 ,]+?)\s*-->$/i;
const SIM_KEYS = ['lmu', 'iracing', 'r3e'];
const SIM_NAMES = {
  lmu: /Le Mans Ultimate|\bLMU\b/,
  iracing: /\biRacing\b/,
  r3e: /\bRaceRoom\b|\bR3E\b/,
};

/** The sims a piece of text names, in SIM_KEYS order. */
function simsNamed(text) {
  return SIM_KEYS.filter((k) => SIM_NAMES[k].test(text));
}

/** A para block that is nothing but a sims marker → its list ('all' → []), else null. */
function markerOf(block) {
  if (!block || block.type !== 'para') return null;
  const m = SIM_MARK.exec(block.spans.map((sp) => sp.s).join('').trim());
  if (!m) return null;
  const words = m[1].toLowerCase().split(/[\s,]+/).filter(Boolean);
  if (words.includes('all')) return [];
  return SIM_KEYS.filter((k) => words.includes(k));
}

/**
 * Put `sims` on each top-level bullet that is for particular sims (see
 * above), consuming any marker line. Blocks are returned, the array rebuilt.
 */
function tagSims(blocks) {
  return (blocks || []).map((b) => {
    if (b.type !== 'item') return b;
    let explicit = null;
    const body = b.body.filter((x) => {
      const m = markerOf(x);
      if (m === null) return true;
      explicit = m;
      return false;
    });
    const item = { ...b, body };
    if (explicit !== null) {
      if (explicit.length) item.sims = explicit;
      return item;
    }
    const first = body[0];
    const title = first && first.type === 'para' ? first.spans.find((sp) => sp.t === 'b') : null;
    if (!title) return item;
    const inTitle = simsNamed(title.s);
    if (inTitle.length !== 1 || /,.*\band\b/.test(title.s)) return item;
    item.sims = inTitle;
    return item;
  });
}

/** Whether a bullet is shown to a driver in `sim` (untagged = everyone's). */
function itemIsFor(item, sim) {
  return !item || !Array.isArray(item.sims) || !item.sims.length || item.sims.includes(sim);
}

/**
 * Whether a release says anything to a driver in `sim`: a bullet for them or
 * for everyone, or prose that is not a bullet at all (an intro paragraph).
 */
function entryHasNewsFor(entry, sim) {
  const blocks = (entry && entry.blocks) || [];
  const items = blocks.filter((b) => b.type === 'item');
  if (!items.length) return blocks.some((b) => b.type === 'para');
  return items.some((b) => itemIsFor(b, sim)) || blocks.some((b) => b.type === 'para');
}

/** The entry for one exact version, or null. */
function findEntry(entries, version) {
  return entries.find((e) => compareVersions(e.version, version) === 0) || null;
}

/**
 * Everything released after `fromVersion` up to and including `toVersion` —
 * i.e. exactly what a driver missed while they were on the old build. Both
 * bounds are optional: with no `fromVersion` you get everything up to `to`.
 */
function entriesSince(entries, fromVersion, toVersion) {
  return entries.filter((e) => {
    if (fromVersion && compareVersions(e.version, fromVersion) <= 0) return false;
    if (toVersion && compareVersions(e.version, toVersion) > 0) return false;
    return true;
  });
}

/* -------------------------------------------------------------------------- */
/*  Loading from disk                                                          */
/* -------------------------------------------------------------------------- */

/**
 * Where CHANGELOG.md lives. `app.getAppPath()` is the repo root in a dev run
 * and the asar root in a packaged one, and the file is listed in
 * `build.files`, so the same join works for both. The extra candidates cover
 * running this module from a script (tests) where no app path is passed.
 */
function candidatePaths(appPath) {
  const out = [];
  if (appPath) out.push(path.join(appPath, 'CHANGELOG.md'));
  out.push(path.join(__dirname, '..', 'CHANGELOG.md'));
  out.push(path.join(process.cwd(), 'CHANGELOG.md'));
  return out;
}

let cache = null;

/**
 * Read + parse the changelog once per run. A missing or unreadable file is not
 * an error worth surfacing — the app simply has no notes to show, and the
 * panel hides the whole feature rather than reporting a failure the driver can
 * do nothing about.
 */
function loadEntries(appPath) {
  if (cache) return cache;
  for (const p of candidatePaths(appPath)) {
    try {
      const text = fs.readFileSync(p, 'utf8');
      const entries = parseChangelog(text);
      if (entries.length) {
        cache = entries;
        return cache;
      }
    } catch {
      /* try the next candidate */
    }
  }
  cache = [];
  return cache;
}

/** Drop the cache (tests, and a dev run editing the file). */
function reset() {
  cache = null;
}

module.exports = {
  compareVersions,
  entriesSince,
  entryHasNewsFor,
  itemIsFor,
  findEntry,
  loadEntries,
  parseChangelog,
  parseInline,
  reset,
  tagSims,
};
