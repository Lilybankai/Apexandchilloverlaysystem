/**
 * electron/referenceSheet.js — Ohne Speed's LMU laptimes sheet, CSV → table.
 * -----------------------------------------------------------------------------
 * The ONE parser for the reference-times spreadsheet. Two callers:
 *
 *   - `scripts/fetch-reference-times.js`, the bake that writes the copy every
 *     installer ships (`overlay/js/data/reference-times.json`), mapping rows with
 *     the hand-written tables in `scripts/reference-tracks.js`;
 *   - `electron/referenceUpdater.js`, which re-fetches the sheet while the app
 *     runs, mapping rows with the tables the SHIPPED file carries (the bake folds
 *     `reference-tracks.js` into it, and `scripts/` is not packaged).
 *
 * Same code, so the app can never parse the sheet differently from the bake.
 * It lives here, not in `scripts/`, because this folder is packaged and that one
 * is not. Pure: no network, no disk, no `process.exit` — it returns
 * `{ data, problems }` and each caller decides what a problem costs (the CLI
 * fails loudly; the app keeps the table it already had).
 *
 * Source: **Ohne Speed's LMU laptimes spreadsheet** — times contributed by
 * beAlien, Go and Hymo. {@link CREDIT} rides on every table this builds.
 */

'use strict';

const SHEET_ID =
  '2PACX-1vTN03UvJDm99byA6vQPZHKOCYVvfxLu1zkJAzdaKyROykzEKY2-Xl1rl1q5znZEf36m88dxMKsY2eaO';
const CSV_URL = `https://docs.google.com/spreadsheets/d/e/${SHEET_ID}/pub?output=csv`;

/** Attribution, copied verbatim into the generated file and rendered in the UI. */
const CREDIT = {
  title: "Ohne Speed's LMU laptimes spreadsheet",
  author: 'Ohne Speed',
  contributors: ['beAlien', 'Go', 'Hymo'],
  sheetUrl: `https://docs.google.com/spreadsheets/d/e/${SHEET_ID}/pubhtml`,
  discordUrl: 'https://discord.com/invite/dFAqhnuSXH',
  youtubeUrl: 'https://www.youtube.com/@ohne_speed',
  note:
    'Reference lap times and the Alien→Offline band labels are Ohne Speed\'s work, ' +
    'used with credit. Apex AIO System only reads them.',
};

/* -------------------------------------------------------------------------- */
/*  Parsing                                                                   */
/* -------------------------------------------------------------------------- */

/** Minimal RFC 4180 reader — quoted fields, escaped quotes, embedded newlines. */
function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else quoted = false;
      } else field += ch;
      continue;
    }
    if (ch === '"') quoted = true;
    else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else if (ch !== '\r') field += ch;
  }
  if (field || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

/** `"1:58.50"` / `"0:53.05"` → milliseconds. `0` when the cell is not a time. */
function timeToMs(raw) {
  const m = /^(\d+):([0-5]?\d)(?:\.(\d{1,3}))?$/.exec(String(raw || '').trim());
  if (!m) return 0;
  const frac = (m[3] || '0').padEnd(3, '0');
  return (Number(m[1]) * 60 + Number(m[2])) * 1000 + Number(frac);
}

const ZONES = { CET: '+01:00', CEST: '+02:00', UTC: '+00:00', GMT: '+00:00', Z: '+00:00' };

/**
 * The sheet's own "Last updated" text → an ISO timestamp with its offset, or
 * `''` when it cannot be read.
 *
 * Ohne writes it as `2026.11.27. 13:28 CET`. The offset is kept rather than
 * normalised to UTC so the calendar date the sheet states is the first ten
 * characters, whatever the hour — the UI prints that date, and a 00:30 CET
 * update must not read as the day before. No zone given means CET, the sheet's
 * own. This is what decides whether a fetched sheet is newer than the one in
 * hand, so an unreadable date is reported, never guessed.
 */
function parseSheetDate(text) {
  const m =
    /(\d{4})[.\-/](\d{1,2})[.\-/](\d{1,2})\.?(?:[\sT]+(\d{1,2}):(\d{2}))?\s*(CEST|CET|UTC|GMT|Z)?/i.exec(
      String(text || ''),
    );
  if (!m) return '';
  const [y, mo, d, h, mi] = [m[1], m[2], m[3], m[4] || '0', m[5] || '0'].map(Number);
  if (mo < 1 || mo > 12 || d < 1 || d > 31 || h > 23 || mi > 59) return '';
  const pad = (n) => String(n).padStart(2, '0');
  const zone = ZONES[(m[6] || 'CET').toUpperCase()];
  const iso = `${y}-${pad(mo)}-${pad(d)}T${pad(h)}:${pad(mi)}:00${zone}`;
  return Number.isFinite(Date.parse(iso)) ? iso : '';
}

/**
 * Locate the header row and the columns we read off it.
 *
 * Resolved by NAME rather than by fixed index: the sheet carries several banner
 * rows above the table and a couple of unlabelled helper columns inside it, and
 * both have moved before. A hard-coded index would keep parsing happily and put
 * the 101% column's times in the 100% slot.
 */
function locateColumns(rows) {
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    const idx = (label) => row.findIndex((c) => c.trim() === label);
    const track = idx('Track');
    const race = idx('~100%');
    if (track < 0 || race < 0) continue;
    const cols = {
      headerRow: i,
      track,
      race,
      patch: idx('Patch'),
      hotlap: idx('Class avgW'),
      fastestCar: idx('Fastest car'),
      fastestTime: idx('Laptime'),
    };
    for (const [name, at] of Object.entries(cols)) {
      if (at < 0) throw new Error(`sheet header is missing the "${name}" column`);
    }
    return cols;
  }
  throw new Error('could not find the header row (no "Track" + "~100%" row)');
}

/**
 * The class cell sits past `Best/Avg` in an unlabelled column, so it is found by
 * VALUE — the first cell holding a class name we recognise. Scanning for the
 * value rather than trusting a position means an inserted column cannot quietly
 * shift every row onto the wrong class.
 */
function classOf(row, after, sheetClasses) {
  for (let i = after; i < row.length; i++) {
    const v = row[i].trim();
    if (sheetClasses.has(v)) return v;
  }
  return '';
}

/** Free-text notes from the banner rows above the table (best effort). */
function readBanner(rows, headerRow) {
  let updated = '';
  for (let i = 0; i < headerRow; i++) {
    for (const cell of rows[i]) {
      const m = /Last updated:\s*(.+)$/i.exec(cell.trim());
      if (m) updated = m[1].trim();
    }
  }
  return updated;
}

/* -------------------------------------------------------------------------- */
/*  Build                                                                     */
/* -------------------------------------------------------------------------- */

/**
 * The sheet's CSV → the reference table, placed on the layouts `tables` maps.
 *
 * `tables` is `{ bands, classes, circuits }` — `reference-tracks.js`'s exports
 * (`BANDS`/`CLASSES`/`CIRCUITS`) for the bake, or the same three keys off the
 * shipped JSON for the app. Never throws: every reason the result cannot be
 * trusted is a `problems` entry `{ kind, message }`:
 *
 *   header    — no recognisable table (reshaped sheet, an HTML error page)
 *   mapping   — two layouts claim one sheet label (a reference-tracks.js bug)
 *   unplaced  — a sheet track label no layout maps: a rename or a new circuit
 *   empty     — a mapped layout received no rows: its label probably changed
 *
 * `data` is `null` only for `header`; otherwise it is built anyway so the CLI
 * can still print what it found. A caller that accepts a table with problems
 * is a bug — both of ours refuse.
 */
function buildReferenceTable(csv, tables, opts = {}) {
  const problems = [];
  const bandsIn = (tables && tables.bands) || [];
  const classes = (tables && tables.classes) || {};
  const circuits = (tables && tables.circuits) || [];

  let rows;
  let cols;
  try {
    rows = parseCsv(String(csv || ''));
    cols = locateColumns(rows);
  } catch (err) {
    return { data: null, problems: [{ kind: 'header', message: err.message }] };
  }
  const sheetUpdated = readBanner(rows, cols.headerRow);

  /** Every sheet class name we know how to place, e.g. `LMGT3`, `LMP2wec`. */
  const sheetClasses = new Set(Object.values(classes).flatMap((c) => c.sheet || []));

  /** Sheet track label → { circuitId, layoutId }. */
  const byLabel = new Map();
  for (const circuit of circuits) {
    for (const layout of circuit.layouts) {
      if (byLabel.has(layout.sheet)) {
        problems.push({
          kind: 'mapping',
          message: `two layouts claim the sheet label "${layout.sheet}"`,
        });
        continue;
      }
      byLabel.set(layout.sheet, { circuitId: circuit.id, layoutId: layout.id });
    }
  }

  /** layoutId → sheetClass → entry. */
  const times = {};
  const unplaced = new Set();
  const skipped = [];
  // Sheet labels that appeared at all, with or without a baseline. A mapped
  // layout whose label is on the sheet but whose every row is "N/A" is a
  // circuit the sheet knows and has not timed yet (Long Beach and Road Atlanta
  // on the day US Track Pass 2 landed) — that is pending, not a rename.
  const seen = new Set();
  let placed = 0;

  for (let i = cols.headerRow + 1; i < rows.length; i++) {
    const row = rows[i];
    const label = (row[cols.track] || '').trim();
    if (!label) continue;
    const sheetClass = classOf(row, cols.fastestTime + 1, sheetClasses);
    if (!sheetClass) continue;

    const hit = byLabel.get(label);
    if (!hit) {
      unplaced.add(label);
      continue;
    }
    seen.add(label);

    const raceMs = timeToMs(row[cols.race]);
    if (!raceMs) {
      // A `#DIV/0!` or blank cell means the sheet has no data for that combo
      // yet. Skipping is right — an entry with no baseline cannot score, and a
      // zero would score everything as infinitely slow.
      skipped.push(`${label} / ${sheetClass}`);
      continue;
    }

    const entry = { raceMs };
    const hotlapMs = timeToMs(row[cols.hotlap]);
    if (hotlapMs) entry.hotlapMs = hotlapMs;
    const fastestMs = timeToMs(row[cols.fastestTime]);
    if (fastestMs) entry.fastestMs = fastestMs;
    const car = (row[cols.fastestCar] || '').trim();
    if (car) entry.fastestCar = car;
    const patch = (row[cols.patch] || '').trim();
    if (patch) entry.patch = patch;

    (times[hit.layoutId] ||= {})[sheetClass] = entry;
    placed++;
  }

  if (unplaced.size) {
    problems.push({
      kind: 'unplaced',
      labels: [...unplaced],
      message:
        `the sheet has ${unplaced.size} track label(s) that reference-tracks.js does not map:\n` +
        [...unplaced].map((l) => `  - ${l}`).join('\n') +
        '\nAdd them (or fix a rename) rather than letting the circuit drop out.',
    });
  }

  const empty = [];
  const pending = [];
  for (const circuit of circuits) {
    for (const layout of circuit.layouts) {
      if (times[layout.id]) continue;
      // `upcoming`: a layout the game has shipped and the sheet has not listed
      // yet (its label is our best guess at how the sheet will spell it). Not
      // on the sheet is expected for those, so it is pending, not a rename.
      if (seen.has(layout.sheet) || layout.upcoming) pending.push(layout.id);
      else empty.push(`${layout.id} ("${layout.sheet}")`);
    }
  }
  if (empty.length) {
    problems.push({
      kind: 'empty',
      message:
        `these mapped layouts got no rows — the sheet label has probably changed:\n` +
        empty.map((l) => `  - ${l}`).join('\n'),
    });
  }

  const data = {
    doc: {
      what: 'Reference lap times per track layout and class, and the pace bands over them.',
      credit: CREDIT,
      sheetUpdated,
      // The same moment, machine-readable: what decides whether one copy of
      // the sheet is newer than another. See parseSheetDate.
      sheetUpdatedAt: parseSheetDate(sheetUpdated),
      generatedAt: (opts.now ? new Date(opts.now) : new Date()).toISOString(),
      generatedBy: opts.generatedBy || 'scripts/fetch-reference-times.js',
      warning: 'Generated file — edit reference-tracks.js and re-run, never this.',
    },
    bands: bandsIn.map((b) => ({
      ...b,
      // JSON has no Infinity; the runtime treats a null ceiling as "and above".
      maxPercent: Number.isFinite(b.maxPercent) ? b.maxPercent : null,
    })),
    classes,
    circuits,
    times,
    stats: { placed, skipped: skipped.length, pending: pending.length },
    skipped,
    // Mapped layouts the sheet lists but has not timed yet. They resolve (the
    // track is known) and then refuse with `no-reference`, which is the honest
    // state until the row fills in.
    pending,
  };
  return { data, problems };
}

/* -------------------------------------------------------------------------- */
/*  Validation — the gate a fetched sheet passes before the app uses it       */
/* -------------------------------------------------------------------------- */

/** Below this a reference "lap" is a fragment; above it, not a circuit lap. */
const MIN_REF_MS = 30_000;
const MAX_REF_MS = 900_000;
/** How far a fetched time may move from the shipped one for the same combo. */
const MIN_RATIO = 0.5;
const MAX_RATIO = 1.5;

function countEntries(times) {
  let n = 0;
  for (const byClass of Object.values(times || {})) n += Object.keys(byClass || {}).length;
  return n;
}

function sheetTime(table) {
  const t = Date.parse((table && table.doc && table.doc.sheetUpdatedAt) || '');
  return Number.isFinite(t) ? t : 0;
}

/** First few items of a list, for a one-line message. */
function some(list, n = 4) {
  return list.slice(0, n).join(', ') + (list.length > n ? ` (+${list.length - n} more)` : '');
}

/**
 * Whether a freshly built table may replace the one the app is using.
 *
 * `built` is {@link buildReferenceTable}'s result. `baked` is the table that
 * shipped with this install — the yardstick, because it passed the bake's loud
 * checks and a human committed it. `current` is the table in use now (the
 * baked one or an earlier fetch), and only its date matters: a sheet older than
 * what we have is never taken, so a stale CDN copy cannot roll the data back.
 *
 * Every check is about the failure that would hurt a driver silently: a renamed
 * track (unplaced / missing), a sheet half-way through being edited (fewer
 * entries), a column shifted onto the wrong numbers (wild times). Any one of
 * them and the answer is no — keeping yesterday's numbers costs nothing.
 *
 * Returns `{ ok, problems: [{ kind, message }] }`.
 */
function validateReferenceTable(built, { baked, current } = {}) {
  const raw = (built && built.problems) || [];
  // An unplaced label ALONE is a circuit the sheet has added (Watkins Glen and
  // Indianapolis on the day LMU 1.5 shipped them), not a rename: a renamed
  // track also leaves its old layout `empty`, and its combos `missing` below.
  // Refusing it would freeze every install on yesterday's numbers until an app
  // release maps the new label, so the rows are dropped (they cannot be
  // placed, exactly as before the sheet had them) and the rest is taken. The
  // bake (scripts/fetch-reference-times.js) still fails loudly on it, which is
  // where a human adds the mapping.
  const onlyNewCircuits = raw.length > 0 && raw.every((p) => p.kind === 'unplaced');
  const problems = onlyNewCircuits ? [] : [...raw];
  const data = built && built.data;
  if (!data) {
    if (!problems.length) problems.push({ kind: 'header', message: 'nothing was built' });
    return { ok: false, problems };
  }
  const base = baked && baked.times ? baked : null;

  if (base) {
    const have = countEntries(data.times);
    const need = countEntries(base.times);
    if (have < need) {
      problems.push({
        kind: 'count',
        message: `only ${have} reference entries, the shipped table has ${need}`,
      });
    }

    const missing = [];
    const wild = [];
    for (const [layoutId, byClass] of Object.entries(base.times)) {
      for (const [cls, entry] of Object.entries(byClass || {})) {
        const next = data.times[layoutId] && data.times[layoutId][cls];
        if (!next) {
          missing.push(`${layoutId}/${cls}`);
          continue;
        }
        const ratio = next.raceMs / entry.raceMs;
        if (!(ratio >= MIN_RATIO && ratio <= MAX_RATIO)) {
          wild.push(`${layoutId}/${cls} ${next.raceMs} ms vs ${entry.raceMs} ms`);
        }
      }
    }
    if (missing.length) {
      problems.push({ kind: 'missing', message: `layout/class gone from the sheet: ${some(missing)}` });
    }
    if (wild.length) {
      problems.push({ kind: 'wild-time', message: `times out of range of the shipped ones: ${some(wild, 3)}` });
    }
  }

  const implausible = [];
  for (const [layoutId, byClass] of Object.entries(data.times || {})) {
    for (const [cls, entry] of Object.entries(byClass || {})) {
      if (!(entry.raceMs >= MIN_REF_MS && entry.raceMs <= MAX_REF_MS)) {
        implausible.push(`${layoutId}/${cls} ${entry.raceMs} ms`);
      }
    }
  }
  if (implausible.length) {
    problems.push({ kind: 'wild-time', message: `implausible reference times: ${some(implausible, 3)}` });
  }

  const at = sheetTime(data);
  if (!at) {
    problems.push({
      kind: 'no-date',
      message: `the sheet's "Last updated" date is unreadable ("${data.doc.sheetUpdated || ''}")`,
    });
  } else {
    const have = Math.max(sheetTime(base), sheetTime(current));
    if (at < have) {
      problems.push({
        kind: 'older',
        message: `the fetched sheet (${data.doc.sheetUpdated}) is older than the one in use`,
      });
    }
  }

  return { ok: problems.length === 0, problems };
}

/**
 * Whether two tables carry the same reference data — times and mapping, not
 * when they were generated. Lets the updater skip a write that changes nothing.
 */
function sameReferenceData(a, b) {
  if (!a || !b) return false;
  const key = (t) =>
    JSON.stringify([t.doc && t.doc.sheetUpdatedAt, t.times, t.circuits, t.classes, t.bands, t.pending]);
  return key(a) === key(b);
}

module.exports = {
  SHEET_ID,
  CSV_URL,
  CREDIT,
  parseCsv,
  timeToMs,
  parseSheetDate,
  buildReferenceTable,
  validateReferenceTable,
  sameReferenceData,
  countEntries,
};
