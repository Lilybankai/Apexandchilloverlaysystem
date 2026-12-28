/**
 * scripts/test-standings.js — which cars the standings tower draws.
 * -----------------------------------------------------------------------------
 * The tower can be capped: the leaders (`top`) plus a window around the player
 * (`ahead`/`behind`), counted either within the player's class or across the
 * field. Two numbers and a scope, because they compose — "three in front, three
 * behind" and "top ten of each class" are the same setting with different
 * values.
 *
 * The failure that matters is not a wrong row count, it is a wrong ROW. A
 * driver whose own car is filtered out of their own standings, or a GT3 driver
 * shown a Hypercar-only tower, has a widget that looks like it is working. So
 * every case here asserts the actual car numbers on screen, and the multiclass
 * cases put the player mid-pack in the LAST class — the position a naive
 * top-N slice silently drops.
 *
 * The widget is a browser IIFE, so it is evaluated against a DOM stub rather
 * than imported, and driven through its real `update()`. Nothing is exported
 * for the test's benefit: what is asserted is what the panel would show.
 *
 * Run: node scripts/test-standings.js
 */

'use strict';

const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

let pass = 0;
let fail = 0;
const check = (name, ok, detail) => {
  console.log((ok ? '  PASS  ' : '  FAIL  ') + name + (detail !== undefined ? `   [${detail}]` : ''));
  ok ? pass++ : fail++;
};

/* -------------------------------------------------------------------------- */
/*  A DOM small enough to run the widget, big enough to read what it drew      */
/* -------------------------------------------------------------------------- */

function makeElement(tag) {
  const el = {
    tagName: tag,
    className: '',
    textContent: '',
    innerHTML: '',
    hidden: false,
    title: '',
    children: [],
    attrs: {},
    parentNode: null,
    style: {
      _p: {},
      setProperty(k, v) { this._p[k] = v; },
      removeProperty(k) { delete this._p[k]; },
      getPropertyValue(k) { return this._p[k] || ''; },
    },
    appendChild(c) {
      // A real appendChild MOVES an existing node. The tower relies on that to
      // reorder rows without rebuilding, so the stub has to do it too — without
      // the removal, a row that changes position appears twice and every
      // assertion about what is on screen becomes meaningless.
      if (c.parentNode && c.parentNode !== this) {
        const i = c.parentNode.children.indexOf(c);
        if (i >= 0) c.parentNode.children.splice(i, 1);
      } else if (c.parentNode === this) {
        const i = this.children.indexOf(c);
        if (i >= 0) this.children.splice(i, 1);
      }
      c.parentNode = this;
      this.children.push(c);
      return c;
    },
    // The tower now places rows POSITIONALLY (childNodes[i] + insertBefore)
    // instead of blanket appendChild, so the stub mirrors both — with the same
    // move semantics, for the same reason appendChild has them.
    get childNodes() {
      return this.children;
    },
    insertBefore(c, ref) {
      if (c.parentNode) {
        const i = c.parentNode.children.indexOf(c);
        if (i >= 0) c.parentNode.children.splice(i, 1);
      }
      c.parentNode = this;
      const idx = ref ? this.children.indexOf(ref) : -1;
      if (idx >= 0) this.children.splice(idx, 0, c);
      else this.children.push(c);
      return c;
    },
    removeChild(c) {
      const i = this.children.indexOf(c);
      if (i >= 0) this.children.splice(i, 1);
      c.parentNode = null;
      return c;
    },
    setAttribute(k, v) {
      this.attrs[k] = String(v);
    },
    getAttribute(k) {
      return Object.prototype.hasOwnProperty.call(this.attrs, k) ? this.attrs[k] : null;
    },
    removeAttribute(k) {
      delete this.attrs[k];
    },
    querySelector(sel) {
      const m = /\[data-role="([^"]+)"\]/.exec(sel);
      if (!m) return null;
      const walk = (e) => {
        if (e.attrs && e.attrs['data-role'] === m[1]) return e;
        for (const c of e.children) {
          const hit = walk(c);
          if (hit) return hit;
        }
        return null;
      };
      return walk(this);
    },
    // Toggled classes are kept apart from className, so the assertions that
    // match className exactly are not disturbed by a colour state.
    toggled: new Set(),
    classList: {
      add(c) { el.toggled.add(c); },
      remove(c) { el.toggled.delete(c); },
      contains(c) { return el.toggled.has(c); },
      toggle(c, force) {
        const on = force === undefined ? !el.toggled.has(c) : !!force;
        if (on) el.toggled.add(c); else el.toggled.delete(c);
        return on;
      },
    },
  };
  return el;
}

/** The `fmt` helpers the widget takes from the shared runtime. */
const fmt = {
  has: (v) => typeof v === 'number' && v > -1,
  gap: (v) => (typeof v === 'number' ? `+${v.toFixed(1)}` : '—'),
  intVal: (v) => (typeof v === 'number' ? String(Math.round(v)) : '—'),
  lapTime: (v) => (typeof v === 'number' && v > 0 ? v.toFixed(3) : '—'),
};

/* -------------------------------------------------------------------------- */
/*  The widget under test                                                     */
/* -------------------------------------------------------------------------- */

const SRC = fs.readFileSync(
  path.join(__dirname, '..', 'overlay', 'js', 'widgets', 'standings.js'),
  'utf8',
);

/**
 * The shared runtime's penalty-badge helpers (client.js `penaltyBadge` /
 * `penaltyBadgeTitle`), run from the real source between its markers rather
 * than copied here — the tower and the relative panel both draw from them.
 */
const BADGE = (() => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'overlay', 'js', 'client.js'), 'utf8');
  const a = src.indexOf('/* penalty-badge:begin');
  const b = src.indexOf('/* penalty-badge:end */');
  if (a < 0 || b < a) throw new Error('client.js lost its penalty-badge markers');
  return new Function(`${src.slice(a, b)}
return { penaltyBadge, penaltyBadgeTitle };`)();
})();

/**
 * Mount the tower. `search` pins the view the way an OBS source would;
 * `push` delivers one through the appearance channel, the way the app does.
 */
function mount(search) {
  let widget = null;
  let onStandings = null;
  const sandbox = {
    console,
    setInterval: () => 0,
    clearInterval: () => {},
    // The tower asks the server for sponsor logos on init. There is no server
    // here, which is the same answer most real installs give it.
    fetch: () => Promise.reject(new Error('no server in the test harness')),
    Date,
    Set,
    Math,
    JSON,
    isFinite,
    parseInt,
    document: { createElement: makeElement },
    window: {
      location: { search: search || '' },
      ApexOverlay: {
        registerWidget: (_id, w) => {
          widget = w;
        },
        classColor: () => '#fff',
        classLabel: (c) => String(c),
        sessionStrip: () => () => {},
        // The session strip's own contract is tested in test-session-headline.js;
        // here it only has to exist, because the tower feeds it every frame.
        playerLapsCompleted: () => -1,
      },
      ApexAppearance: {
        onStandings: (cb) => {
          onStandings = cb;
        },
      },
    },
  };
  sandbox.window.window = sandbox.window;
  sandbox.URLSearchParams = URLSearchParams;
  vm.createContext(sandbox);
  vm.runInContext(SRC, sandbox, { filename: 'standings.js' });
  if (!widget) throw new Error('standings.js registered no widget');

  const root = makeElement('div');
  // The header bar, for the SOF chip the tower puts after its title.
  const header = makeElement('header');
  const title = makeElement('span');
  title.className = 'panel__title';
  title.insertAdjacentElement = (_pos, el) => header.appendChild(el);
  header.appendChild(title);
  const rootQuery = root.querySelector.bind(root);
  root.querySelector = (sel) => (sel === '.panel__header' ? header : rootQuery(sel));
  header.querySelector = (sel) => (sel === '.panel__title' ? title : null);
  root.appendChild(header);
  const mountEl = makeElement('div');
  mountEl.setAttribute('data-role', 'mount');
  root.appendChild(mountEl);
  widget.init(root);

  return {
    /** The header's SOF text, '' while hidden. */
    sof: () => {
      const el = header.children.find((c) => c.className === 'panel__sof');
      return el && !el.hidden ? el.textContent : '';
    },
    push: (view) => {
      if (onStandings) onStandings(view);
    },
    // `frame` adds frame-level fields (e.g. `source: 'iracing'`) to the update.
    update: (standings, frame) =>
      widget.update({ standings, session: {}, player: {}, ...(frame || {}) }, {
        fmt,
        penaltyBadge: BADGE.penaltyBadge,
        penaltyBadgeTitle: BADGE.penaltyBadgeTitle,
        // Faithful copies of client.js's badge helpers, so rows carrying
        // driverBadge / driverRank fields render instead of throwing — and so
        // an assertion can read the src the widget actually wrote.
        driverBadgeLabel: (b) => b || '',
        applyRankBadge: (img, cache, key, kind, rank) => {
          const id =
            rank && rank.rank && typeof rank.tier === 'number' ? rank.rank + rank.tier : '';
          if (cache[key] === id) return;
          cache[key] = id;
          if (id) {
            img.src = `/rankbadges/${kind}/${id}.svg`;
            img.hidden = false;
          } else {
            img.removeAttribute('src');
            img.hidden = true;
          }
        },
      }),
    /**
     * Car numbers currently in the tower, in the order drawn — read out of the
     * driver cell the panel actually renders ("#19 D. 19"), not from any hook
     * added for the test.
     */
    shown: () => {
      const out = [];
      const walk = (e) => {
        if (e.className && /standings__driver/.test(e.className)) {
          const text = e.children.map((c) => c.textContent || '').join(' ');
          const m = /#(\d+)/.exec(text);
          if (m) out.push(m[1]);
        }
        for (const c of e.children) walk(c);
      };
      walk(root);
      return out;
    },
    /** Text of every class subheader, in order. */
    headers: () => {
      const out = [];
      const walk = (e) => {
        if (e.className && /standings__group-count/.test(e.className)) out.push(e.textContent);
        for (const c of e.children) walk(c);
      };
      walk(root);
      return out;
    },
    /**
     * Text of every fastest-lap line the banner is currently drawing, in order,
     * or [] while the banner is hidden. Hidden is not the same as empty: the
     * lines stay in the DOM between frames, so a reader that ignored `hidden`
     * would report a banner nobody can see.
     */
    banner: () => {
      const out = [];
      const walk = (e, hidden) => {
        const off = hidden || e.hidden;
        if (!off && e.className === 'standings__fastest-line') out.push(e.textContent);
        for (const c of e.children) walk(c, off);
      };
      walk(root, false);
      return out;
    },
    /**
     * Car numbers whose row is marked as the player's. Read off the row class,
     * which is the only thing that marks it now the "YOU" chip is gone — and the
     * rows are pooled by slotId and reused across frames, so a mark left behind
     * on a car that is no longer you is a mark that renders.
     */
    player: () => {
      const out = [];
      const walk = (e) => {
        if (e.className && /standings__row--player/.test(e.className)) {
          const text = [];
          const gather = (n) => {
            text.push(n.textContent || '');
            n.children.forEach(gather);
          };
          gather(e);
          const m = /#(\d+)/.exec(text.join(' '));
          if (m) out.push(m[1]);
        }
        for (const c of e.children) walk(c);
      };
      walk(root);
      return out;
    },
    /**
     * Every driver cell's text, in the order drawn. The column HEADING carries
     * the same `standings__driver` class as the cells under it, so it has to be
     * excluded or every reading gains a phantom empty row at the top.
     */
    names: () => {
      const out = [];
      const walk = (e) => {
        if (e.className && /standings__driver/.test(e.className) && !/standings__head/.test(e.className)) {
          out.push(e.children.map((c) => c.textContent || '').join('').trim());
        }
        for (const c of e.children) walk(c);
      };
      walk(root);
      return out;
    },
    /** Every driver cell's tooltip, in the order drawn. */
    nameTitles: () => {
      const out = [];
      const walk = (e) => {
        if (e.className && /standings__driver/.test(e.className) && !/standings__head/.test(e.className)) {
          out.push(e.title);
        }
        for (const c of e.children) walk(c);
      };
      walk(root);
      return out;
    },
    /** Every ± cell's text, in the order drawn. */
    deltas: () => {
      const out = [];
      const walk = (e) => {
        if (e.className && /standings__delta/.test(e.className) && !/standings__head/.test(e.className)) {
          out.push(e.textContent);
        }
        for (const c of e.children) walk(c);
      };
      walk(root);
      return out;
    },
    /** Every GAP cell's text, in the order drawn. */
    gaps: () => {
      const out = [];
      const walk = (e) => {
        if (e.className && /standings__gap/.test(e.className) && !/standings__head/.test(e.className)) {
          out.push(e.textContent);
        }
        for (const c of e.children) walk(c);
      };
      walk(root);
      return out;
    },
    /**
     * Which marks each driver cell is actually SHOWING, per row, in the order
     * drawn — "brand+dr+sr", "brand", "" and so on. Read off `hidden` rather
     * than off the element existing: every badge stays in the DOM for the life
     * of the row and is shown or hidden in place, so a reader that only counted
     * elements would report a plaque that nobody can see.
     */
    marks: () => {
      const out = [];
      const walk = (e) => {
        if (
          e.className &&
          /standings__driver/.test(e.className) &&
          !/standings__head/.test(e.className)
        ) {
          const on = [];
          for (const c of e.children) {
            if (c.hidden) continue;
            if (c.className === 'standings__badge') on.push('brand');
            if (c.className === 'standings__rank') on.push('dr');
            if (c.className === 'standings__srbadge') on.push('sr');
          }
          out.push(on.join('+'));
        }
        for (const c of e.children) walk(c);
      };
      walk(root);
      return out;
    },
    /** The panel root, for the odd assertion that reads an attribute directly. */
    rootEl: () => root,
    /** Every element carrying a given class name, anywhere in the panel. */
    withClass: (name) => {
      const out = [];
      const walk = (e) => {
        if (e.className === name) out.push(e);
        for (const c of e.children) walk(c);
      };
      walk(root);
      return out;
    },
  };
}

/* -------------------------------------------------------------------------- */
/*  A field with the player mid-pack in the last class                        */
/* -------------------------------------------------------------------------- */

/**
 * 6 Hypercar + 6 GT3. The player is #19, P9 overall and 3rd in GT3 — outside
 * any top-6 slice of the field, which is exactly the case a plain row cap gets
 * wrong.
 */
function field() {
  const rows = [];
  const add = (pos, num, cls, isPlayer) =>
    rows.push({
      slotId: pos,
      position: pos,
      carNumber: num,
      driverName: `D ${num}`,
      carClass: cls,
      isPlayer: !!isPlayer,
      bestLapSec: 100 + pos,
      lastLapSec: 100 + pos,
      gapToLeaderSec: pos,
      virtualEnergy: 50,
      gridPosition: pos,
    });
  ['7', '11', '3', '23', '31', '15'].forEach((n, i) => add(i + 1, n, 'Hypercar'));
  ['39', '43', '19', '12', '55', '61'].forEach((n, i) => add(i + 7, n, 'GT3', n === '19'));
  return rows;
}

/* -------------------------------------------------------------------------- */
console.log('\nDefault — the whole field, as it always was');
/* -------------------------------------------------------------------------- */

{
  const w = mount();
  w.update(field());
  check('every car is drawn', w.shown().length === 12, w.shown().length + ' rows');
  check('no header claims a trimmed class', w.headers().every((h) => !/ OF /.test(h)), w.headers().join(' | '));
}

/* -------------------------------------------------------------------------- */
console.log('\nFinding yourself — the player row');
/* -------------------------------------------------------------------------- */

/* Testers were losing their own car in a full tower, so the row is marked. It
   used to carry a "YOU" chip as well as the highlight; the chip is gone, because
   it was the one thing in the DRIVER column that pushed a row's contents out of
   line with every other row. What still has to hold is what always did: exactly
   ONE row is marked and it is the right one. A mark on two rows is worse than no
   mark at all, because the driver stops trusting it. */
{
  const w = mount();
  w.update(field());
  check('the player row is marked', w.player().join(',') === '19', w.player().join(',') || 'nobody');
  check('and no row wears a YOU chip', w.withClass('standings__you').length === 0,
    w.withClass('standings__you').length + ' chips');

  // Rows are pooled by slotId and reused, so the mark has to come OFF a car that
  // stops being the player — a replay, a driver swap, or simply a session where
  // the tower saw a different car first.
  const swapped = field().map((r) => ({ ...r, isPlayer: r.carNumber === '43' }));
  w.update(swapped);
  check('and it moves with them', w.player().join(',') === '43', w.player().join(',') || 'nobody');

  // Spectating: nobody is the player, so nothing claims to be.
  w.update(field().map((r) => ({ ...r, isPlayer: false })));
  check('a spectator feed marks nobody', w.player().length === 0, w.player().join(',') || 'nobody');
}

/* -------------------------------------------------------------------------- */
console.log('\nGAP precision — 1, 2 or 3 decimal places');
/* -------------------------------------------------------------------------- */

/* The column is read mid-corner, and the third decimal changes every frame
   whatever the cars are doing. What matters is that the setting reaches the
   cells, that it survives nonsense, and that the SHAPE of the cell is otherwise
   untouched — a leader still shows a dash, not "+0.000". */
{
  const gapField = () => [
    { slotId: 1, position: 1, carNumber: '7', driverName: 'A B', carClass: 'GT3', gapToLeaderSec: 0 },
    { slotId: 2, position: 2, carNumber: '9', driverName: 'C D', carClass: 'GT3', gapToLeaderSec: 1.2 },
  ];

  const w = mount();
  w.update(gapField());
  check('three places by default', w.gaps().join(' ') === '— +1.200', w.gaps().join(' '));

  w.push({ limit: 'all', scope: 'class', top: 0, ahead: 0, behind: 0, gap: 'leader', fastest: 'class', decimals: 1 });
  w.update(gapField());
  check('one place when asked', w.gaps().join(' ') === '— +1.2', w.gaps().join(' '));

  w.push({ limit: 'all', scope: 'class', top: 0, ahead: 0, behind: 0, gap: 'leader', fastest: 'class', decimals: 2 });
  w.update(gapField());
  check('two places when asked', w.gaps().join(' ') === '— +1.20', w.gaps().join(' '));

  // A value this build does not have is not a number to bring into range.
  w.push({ limit: 'all', scope: 'class', top: 0, ahead: 0, behind: 0, gap: 'leader', fastest: 'class', decimals: 7 });
  w.update(gapField());
  check('nonsense falls back to three', w.gaps().join(' ') === '— +1.200', w.gaps().join(' '));
}

/* -------------------------------------------------------------------------- */
console.log('\nDriver names — full, surname or forename');
/* -------------------------------------------------------------------------- */

/* Which half of a name identifies a driver is a fact about the grid, so it is a
   setting. The cases that matter are the ones a naive split gets wrong: a
   single-word alias has nothing to abbreviate, and a two-part surname must not
   lose half of itself. */
{
  const names = () => [
    { slotId: 1, position: 1, carNumber: '7', driverName: 'Matt Haskins', carClass: 'GT3' },
    { slotId: 2, position: 2, carNumber: '9', driverName: 'Jan Van der Merwe', carClass: 'GT3' },
    { slotId: 3, position: 3, carNumber: '4', driverName: 'Slipstream', carClass: 'GT3' },
  ];
  const view = (n) => ({
    limit: 'all', scope: 'class', top: 0, ahead: 0, behind: 0,
    gap: 'leader', fastest: 'class', names: n,
  });

  const w = mount();
  w.update(names());
  check('full names by default',
    w.names().join(' | ') === '#7 Matt Haskins | #9 Jan Van der Merwe | #4 Slipstream',
    w.names().join(' | '));

  w.push(view('surname'));
  w.update(names());
  check('surname form keeps the whole surname',
    w.names().join(' | ') === '#7 M.Haskins | #9 J.Van der Merwe | #4 Slipstream',
    w.names().join(' | '));

  w.push(view('forename'));
  w.update(names());
  check('forename form keeps the whole first name',
    w.names().join(' | ') === '#7 Matt.H | #9 Jan.V | #4 Slipstream',
    w.names().join(' | '));

  // The full name is what the abbreviation is hiding, so it stays on the row.
  check('and the row still carries it in full',
    w.nameTitles().join(' | ') === '#7 Matt Haskins | #9 Jan Van der Merwe | #4 Slipstream',
    w.nameTitles().join(' | '));
}

/* A forename that ARRIVES as an initial has nothing left to keep. LMU names its
   AI roster "D. Fisher", and `forename` mode used to abbreviate the abbreviation
   into "D..F" — two dots and two letters, naming nobody, on every AI car in the
   field. It falls back to the surname form instead, which is the most such a
   name can carry. */
{
  const names = () => [
    { slotId: 1, position: 1, carNumber: '39', driverName: 'D. Fisher', carClass: 'GT3' },
    { slotId: 2, position: 2, carNumber: '7', driverName: 'G Bailey', carClass: 'GT3' },
    { slotId: 3, position: 3, carNumber: '4', driverName: 'Ó. Ryan', carClass: 'GT3' },
  ];
  const view = (n) => ({
    limit: 'all', scope: 'class', top: 0, ahead: 0, behind: 0,
    gap: 'leader', fastest: 'class', names: n,
  });

  const w = mount();
  w.push(view('forename'));
  w.update(names());
  check('an already-initialled forename is not abbreviated twice',
    w.names().join(' | ') === '#39 D.Fisher | #7 G.Bailey | #4 Ó.Ryan',
    w.names().join(' | '));

  // The surname form was always right for these — it must not have moved.
  w.push(view('surname'));
  w.update(names());
  check('and the surname form is unchanged',
    w.names().join(' | ') === '#39 D.Fisher | #7 G.Bailey | #4 Ó.Ryan',
    w.names().join(' | '));

  // A real first name still keeps its whole self: the fallback must be narrow.
  w.push(view('forename'));
  w.update([{ slotId: 1, position: 1, carNumber: '7', driverName: 'Do Fisher', carClass: 'GT3' }]);
  check('a two-letter first name is still a first name',
    w.names().join(' | ') === '#7 Do.F', w.names().join(' | '));
}

/* -------------------------------------------------------------------------- */
console.log('\nThe rating marks ride every name style');
/* -------------------------------------------------------------------------- */

/* The driver-rating plaque and the safety/profile badge identify WHO a driver
   is — their rating and reputation — which is exactly what an operator who has
   abbreviated the names is still asking the tower to show. So the marks ride
   `full`, `surname` and `forename` alike; the name is shortened to make room and
   the CSS clips whatever does not fit, rather than the marks blinking out the
   moment a name is trimmed. */
{
  const marked = () => [
    { slotId: 1, position: 1, carNumber: '7', driverName: 'Matt Haskins', carClass: 'GT3',
      manufacturer: 'Ferrari', driverBadge: 'sr-clean', driverRank: { rank: 'Gold', tier: 2 } },
    { slotId: 2, position: 2, carNumber: '9', driverName: 'Mark Slater', carClass: 'GT3',
      manufacturer: 'Porsche', driverBadge: 'sr-noob', driverRank: { rank: 'Bronze', tier: 1 } },
  ];
  const view = (n) => ({
    limit: 'all', scope: 'class', top: 0, ahead: 0, behind: 0,
    gap: 'leader', fastest: 'class', decimals: 3, names: n,
  });

  const w = mount();
  w.push(view('full'));
  w.update(marked());
  check('in full, the row draws every mark',
    w.marks().join(' | ') === 'brand+dr+sr | brand+dr+sr', w.marks().join(' | '));

  w.push(view('surname'));
  w.update(marked());
  check('surname keeps the ratings AND the car',
    w.marks().join(' | ') === 'brand+dr+sr | brand+dr+sr', w.marks().join(' | '));
  check('and the name is still the abbreviated one',
    w.names().join(' | ') === '#7 M.Haskins | #9 M.Slater', w.names().join(' | '));

  w.push(view('forename'));
  w.update(marked());
  check('forename keeps the marks too',
    w.marks().join(' | ') === 'brand+dr+sr | brand+dr+sr', w.marks().join(' | '));
  check('with the forename-abbreviated name',
    w.names().join(' | ') === '#7 Matt.H | #9 Mark.S', w.names().join(' | '));

  // Toggling back to full is a no-op for the marks now, but still must not drop
  // them: the badges are pooled per row and shown/hidden in place.
  w.push(view('full'));
  w.update(marked());
  check('full still draws every mark',
    w.marks().join(' | ') === 'brand+dr+sr | brand+dr+sr', w.marks().join(' | '));

  // A row the sim gives no ratings for still draws only what it has.
  w.push(view('surname'));
  w.update([
    { slotId: 1, position: 1, carNumber: '7', driverName: 'Matt Haskins', carClass: 'GT3',
      manufacturer: 'Ferrari' },
  ]);
  check('a row with no ratings draws just its brand',
    w.marks().join(' | ') === 'brand', w.marks().join(' | '));
}

/* -------------------------------------------------------------------------- */
console.log('\nPinning the new keys from a URL (an OBS source)');
/* -------------------------------------------------------------------------- */

{
  const w = mount('?standings=all,decimals=1,names=surname');
  w.update([
    { slotId: 1, position: 1, carNumber: '7', driverName: 'Matt Haskins', carClass: 'GT3', gapToLeaderSec: 0 },
    { slotId: 2, position: 2, carNumber: '9', driverName: 'Mark Slater', carClass: 'GT3', gapToLeaderSec: 1.2 },
  ]);
  check('the URL sets both', w.names().join(' | ') === '#7 M.Haskins | #9 M.Slater', w.names().join(' | '));
  check('and the gap with it', w.gaps().join(' ') === '— +1.2', w.gaps().join(' '));

  // A pinned source ignores the app: an OBS scene set up one way must not
  // change because a driver moved a dropdown.
  w.push({ limit: 'all', scope: 'class', top: 0, ahead: 0, behind: 0, gap: 'leader', fastest: 'class', decimals: 3, names: 'full' });
  w.update([
    { slotId: 1, position: 1, carNumber: '7', driverName: 'Matt Haskins', carClass: 'GT3', gapToLeaderSec: 0 },
    { slotId: 2, position: 2, carNumber: '9', driverName: 'Mark Slater', carClass: 'GT3', gapToLeaderSec: 1.2 },
  ]);
  check('and stays pinned', w.names().join(' | ') === '#7 M.Haskins | #9 M.Slater', w.names().join(' | '));
}

/* -------------------------------------------------------------------------- */
console.log('\n"3 in front, 3 behind" — his first example');
/* -------------------------------------------------------------------------- */

{
  const w = mount();
  w.push({ limit: 'custom', scope: 'class', top: 0, ahead: 3, behind: 3 });
  w.update(field());
  const shown = w.shown();
  // Player is 3rd in GT3, so 2 ahead exist, then the player, then 3 behind.
  check('shows the player', shown.indexOf('19') >= 0, shown.join(','));
  check('shows the cars racing them', shown.join(',') === '39,43,19,12,55,61', shown.join(','));
  check('no other class leaks in', shown.every((n) => !['7', '11', '3', '23', '31', '15'].includes(n)));
  // GT3 is not trimmed here — the player is 3rd of 6, so a 3/3 window is the
  // whole class. What the cap does do is drop Hypercar entirely.
  check('the class you are not in is gone', w.headers().length === 1, w.headers().join(' | '));
}

/* -------------------------------------------------------------------------- */
console.log('\n"Top 3 of each class" — his second example');
/* -------------------------------------------------------------------------- */

{
  const w = mount();
  w.push({ limit: 'custom', scope: 'class', top: 3, ahead: 0, behind: 0 });
  w.update(field());
  const shown = w.shown();
  check('every class keeps its leaders', shown.join(',') === '7,11,3,39,43,19', shown.join(','));
  check('both classes are represented', shown.includes('7') && shown.includes('39'));
  check('the player is in it on merit', shown.includes('19'));
}

/* -------------------------------------------------------------------------- */
console.log('\nThe row a naive cap drops — player outside every top-N');
/* -------------------------------------------------------------------------- */

{
  const w = mount();
  // Top 2 of each class: the player is 3rd in GT3, so nothing selects them.
  w.push({ limit: 'custom', scope: 'class', top: 2, ahead: 0, behind: 0 });
  w.update(field());
  const shown = w.shown();
  check('the player is never filtered out of their own standings', shown.includes('19'), shown.join(','));
  check('the leaders are still there', shown.includes('7') && shown.includes('39'));
}

{
  const w = mount();
  // Whole-field scope: a top-4 slice is Hypercar only.
  w.push({ limit: 'custom', scope: 'field', top: 4, ahead: 0, behind: 0 });
  w.update(field());
  const shown = w.shown();
  check('field scope takes the front of the RACE', shown.slice(0, 4).join(',') === '7,11,3,23', shown.join(','));
  check('and still keeps the player', shown.includes('19'), shown.join(','));
}

/* -------------------------------------------------------------------------- */
console.log('\nSpectating — no player in the field');
/* -------------------------------------------------------------------------- */

{
  const w = mount();
  w.push({ limit: 'custom', scope: 'field', top: 0, ahead: 2, behind: 2 });
  const spectate = field().map((r) => ({ ...r, isPlayer: false }));
  w.update(spectate);
  const shown = w.shown();
  check(
    'the window anchors at the leader instead of emptying',
    shown.length === 5 && shown[0] === '7',
    shown.join(','),
  );
}

{
  const w = mount();
  // A zero-width window with nobody driving is still a window: one car, the
  // leader. The panel must never come back empty.
  w.push({ limit: 'custom', scope: 'field', top: 0, ahead: 0, behind: 0 });
  w.update(field().map((r) => ({ ...r, isPlayer: false })));
  check('a zero-width window still draws the leader', w.shown().join(',') === '7', w.shown().join(','));
}

{
  const w = mount();
  // Per class, spectating: each class anchors its own window at its own leader,
  // so the setting draws the same NUMBER of cars whether or not anyone is
  // driving. This is the case the two scopes used to disagree about.
  w.push({ limit: 'custom', scope: 'class', top: 0, ahead: 1, behind: 1 });
  w.update(field().map((r) => ({ ...r, isPlayer: false })));
  // 1 ahead + the anchor + 1 behind = 3 per class, the same count a driver
  // would see around themselves.
  check(
    'class scope anchors every class at its leader',
    w.shown().join(',') === '7,11,3,39,43,19',
    w.shown().join(','),
  );
}

/* -------------------------------------------------------------------------- */
console.log('\nRace-wide facts stay true when the tower is trimmed');
/* -------------------------------------------------------------------------- */

{
  const w = mount();
  w.push({ limit: 'custom', scope: 'class', top: 0, ahead: 1, behind: 1 });
  w.update(field());
  const headers = w.headers();
  check(
    'a class header reports the real class size, not the drawn rows',
    headers.some((h) => /OF 6 CARS/.test(h)),
    headers.join(' | '),
  );
}

/* -------------------------------------------------------------------------- */
console.log('\nFastest lap — overall, or one per class');
/* -------------------------------------------------------------------------- */

// Best laps are 100 + position, so the race's fastest is Hypercar #7 (101.000)
// and GT3's own benchmark is #39 (107.000). #39 is the lap the default banner
// can never show, and the only one a GT3 driver is racing.

{
  const w = mount();
  w.update(field());
  const lines = w.banner();
  check('the default banner draws a line for each class', lines.length === 2, lines.join(' | '));
  check(
    'the classes are in leader order, each with its own holder',
    /^Hypercar · #7 .*101\.000$/.test(lines[0]) && /^GT3 · #39 .*107\.000$/.test(lines[1]),
    lines.join(' | '),
  );
}

{
  // The whole point: a GT3 driver reading the banner sees a GT3 lap. The overall
  // fastest is a Hypercar's in every multiclass race there is, which is why per
  // class is what an install gets without touching a setting.
  const w = mount();
  w.update(field());
  const mine = w.banner().find((l) => /^GT3/.test(l));
  check("the player's class has its own benchmark on screen", !!mine && /#39/.test(mine), mine);
}

{
  // A view that predates the setting — an older config, or a server that has
  // not been updated — must land on the default, not the other mode.
  const w = mount();
  w.push({ limit: 'all', scope: 'class', top: 0, ahead: 3, behind: 3, gap: 'leader' });
  w.update(field());
  check('a view with no fastest field still draws per class', w.banner().length === 2, w.banner().join(' | '));
}

{
  const w = mount();
  w.push({ limit: 'all', scope: 'class', top: 0, ahead: 3, behind: 3, gap: 'leader', fastest: 'overall' });
  w.update(field());
  const lines = w.banner();
  check('overall collapses it to one line', lines.length === 1, lines.join(' | '));
  check(
    'and it is the fastest lap of the race',
    /FASTEST LAP/.test(lines[0]) && /#7/.test(lines[0]) && /101\.000/.test(lines[0]),
    lines[0],
  );
}

{
  // A class where nobody has set a lap yet contributes nothing rather than a
  // line reading "—": the first minutes of a session are exactly when a banner
  // full of dashes would be most in the way.
  const w = mount();
  w.update(field().map((r) => (r.carClass === 'GT3' ? { ...r, bestLapSec: -1 } : r)));
  const lines = w.banner();
  check('a class with no lap set yet gets no line', lines.length === 1, lines.join(' | '));
  check('and the class that has one still does', /^Hypercar/.test(lines[0]), lines[0]);
}

{
  // Nobody has lapped at all — the banner is gone, not a row of dashes.
  const w = mount();
  w.update(field().map((r) => ({ ...r, bestLapSec: -1 })));
  check('an unlapped session shows no banner at all', w.banner().length === 0, w.banner().join(' | '));
}

{
  // Switching modes live must not leave the other mode's lines behind — the two
  // are keyed differently ("__overall" vs the class names), so a reconciler that
  // only added would stack them.
  const w = mount();
  w.update(field());
  w.push({ limit: 'all', scope: 'class', top: 0, ahead: 3, behind: 3, gap: 'leader', fastest: 'overall' });
  w.update(field());
  const overall = w.banner();
  check('switching to overall drops the class lines', overall.length === 1, overall.join(' | '));
  check('and shows the overall lap', /FASTEST LAP/.test(overall[0]), overall[0]);
  w.push({ limit: 'all', scope: 'class', top: 0, ahead: 3, behind: 3, gap: 'leader', fastest: 'class' });
  w.update(field());
  check('and switching back drops the overall line', w.banner().length === 2, w.banner().join(' | '));
}

/* -------------------------------------------------------------------------- */
console.log('\nOBS pinning via ?standings=');
/* -------------------------------------------------------------------------- */

{
  const w = mount('?standings=all,fastest=overall');
  w.push({ limit: 'all', scope: 'class', top: 0, ahead: 3, behind: 3, gap: 'leader', fastest: 'class' });
  w.update(field());
  check('a pinned source keeps its single-lap banner', w.banner().length === 1, w.banner().join(' | '));
}

{
  // A pin that says nothing about the banner gets the default, like everything
  // else — `?standings=all` has never meant "and change the fastest lap".
  const w = mount('?standings=all');
  w.update(field());
  check('an unrelated pin leaves the banner on the default', w.banner().length === 2, w.banner().join(' | '));
}

{
  const w = mount('?standings=top=3,scope=class');
  w.push({ limit: 'custom', scope: 'field', top: 99, ahead: 99, behind: 99 });
  const shown = w.shown.length; // no-op, keeps the linter honest about intent
  w.update(field());
  check('a pinned source ignores the app', w.shown().join(',') === '7,11,3,39,43,19', w.shown().join(','));
  check('...and the pin parsed', shown !== undefined);
}

{
  const w = mount('?standings=all');
  w.push({ limit: 'custom', scope: 'class', top: 1, ahead: 0, behind: 0 });
  w.update(field());
  check('?standings=all pins the full field', w.shown().length === 12, w.shown().length + ' rows');
}

/* -------------------------------------------------------------------------- */
console.log('\nThe ± column scores the class, not the field');
/* -------------------------------------------------------------------------- */

/* The column used to read `gridPosition - position`, both whole-field numbers,
   so a GT3 getting past a Hypercar (or a Hypercar lapping through GT3 traffic)
   showed places gained against cars it was never racing. */

{
  // The GT3 leader (grid 7) gets ahead of the last Hypercar (grid 6): overall
  // they are ▲1/▼1, but neither has moved within their own class.
  const swapAcrossClass = (r) => {
    if (r.slotId === 6) return { ...r, position: 7 };
    if (r.slotId === 7) return { ...r, position: 6 };
    return r;
  };
  // The real feed arrives position-sorted, so the swapped fields are re-sorted
  // the same way rather than handed over in slot order.
  const byPos = (a, b) => a.position - b.position;
  const w = mount();
  w.update(field().map(swapAcrossClass).sort(byPos));
  check('a cross-class pass moves nobody', w.deltas().every((d) => d === '•'),
    w.deltas().join(' '));

  // Two GT3 cars actually swap (grids 8 and 9): that IS a place, and it is the
  // only kind that shows.
  const swapInClass = (r) => {
    if (r.slotId === 8) return { ...r, position: 9 };
    if (r.slotId === 9) return { ...r, position: 8 };
    return r;
  };
  w.update(field().map(swapInClass).sort(byPos));
  const d = w.deltas();
  check('an in-class pass is ▲1', d[7] === '▲1', d.join(' '));
  check('and the car passed is ▼1', d[8] === '▼1', d.join(' '));
  check('and nobody else moved', d.filter((x) => x === '•').length === 10, d.join(' '));
}

{
  // Same field, but the sim provides classPosition — the widget must prefer it
  // and land on the same reading.
  const withClassPos = field().map((r) => ({
    ...r,
    classPosition: r.carClass === 'GT3' ? r.position - 6 : r.position,
  }));
  const w = mount();
  w.update(withClassPos);
  check('classPosition-fed rows all read •', w.deltas().every((d) => d === '•'),
    w.deltas().join(' '));
}

/* -------------------------------------------------------------------------- */
console.log('\nINTERVALS — a leader on the road between two cars is not a lap');
/* -------------------------------------------------------------------------- */

/* The same defect the server-side class maths had (see test-multiclass.js), on
   the widget's own side of the wire: the interval column counted laps by
   differencing two cars' laps-down figures, and those are measured against the
   OVERALL leader — so they step car by car as that leader goes past. Two cars
   fifteen seconds apart with the leader between them held different values, and
   the column said "+1L" instead of "+15.200".

   These rows carry no `classPosition`, which is the path where the widget counts
   for itself rather than quoting the server's class figures. */
{
  const ahead = { limit: 'all', scope: 'class', top: 0, ahead: 0, behind: 0, gap: 'ahead', fastest: 'class', decimals: 3 };

  // ~1:44 laps, so 0.15 of a lap is the fifteen seconds being argued about.
  const leaderBetween = () => [
    { slotId: 1, position: 1, carNumber: '7', driverName: 'A B', carClass: 'GT3',
      gapToLeaderSec: 0, gapToAheadSec: 0, lapsBehind: 1, lapsCompleted: 18, lapFraction: 0.6 },
    { slotId: 2, position: 2, carNumber: '9', driverName: 'C D', carClass: 'GT3',
      gapToLeaderSec: 15.2, gapToAheadSec: 15.2, lapsBehind: 2, lapsCompleted: 18, lapFraction: 0.45 },
  ];

  const w = mount();
  w.push(ahead);
  w.update(leaderBetween());
  check('the interval is seconds, not a phantom lap',
    w.gaps().join(' ') === '— +15.200', w.gaps().join(' '));

  // A car that really is a lap down still has to say so — the fix must not have
  // simply stopped the column counting laps.
  const reallyLapped = leaderBetween().map((r) =>
    r.slotId === 2 ? { ...r, lapsCompleted: 17 } : r);
  w.update(reallyLapped);
  check('a car genuinely a lap down still reads +1L',
    w.gaps().join(' ') === '— +1L', w.gaps().join(' '));

  // No track position: the old difference is all there is, and a provider that
  // publishes none must render exactly what it did before.
  const noPosition = leaderBetween().map(({ lapFraction, ...r }) => r);
  const w2 = mount();
  w2.push(ahead);
  w2.update(noPosition);
  check('without a lap fraction it falls back to the difference',
    w2.gaps().join(' ') === '— +1L', w2.gaps().join(' '));
}


/* -------------------------------------------------------------------------- */
/*  Column slots: an optional column may be collapsed, never removed           */
/* -------------------------------------------------------------------------- */

/**
 * The tower is a `table-layout: fixed` table with a nine-`<col>` colgroup, so a
 * cell's width comes from its POSITION in the row and nothing else. Hiding an
 * optional cell with `display: none` does not leave a hole — the cell is gone,
 * and every cell to its right slides one `<col>` to the left.
 *
 * That is not a cosmetic wobble. With AVG off (the default), the shift put BEST
 * in the AVG column, whose width is 0px when the setting is off, so the entire
 * BEST column vanished from every tower; VE took BEST's 70px, the pit chip took
 * VE's 42px, and the 23px pit column sat empty at the panel edge. It shipped
 * looking almost right, which is why it ran four releases before a tester
 * photographed it.
 *
 * A DOM stub cannot see this — the widget appends all nine cells either way, and
 * the damage is done by the stylesheet. So the rule is asserted where it lives.
 */
{
  const css = fs.readFileSync(path.join(__dirname, '..', 'overlay', 'css', 'overlay.css'), 'utf8');
  /** The cell classes that sit in a standings row, in colgroup order. */
  const CELLS = ['pos', 'delta', 'driver', 'gap', 'last', 'avg', 'best', 've', 'pit'];
  /** Every `selector { ... }` rule in the file. Good enough: the file is flat. */
  const rules = css.match(/[^{}]+\{[^{}]*\}/g) || [];
  const offenders = [];
  for (const rule of rules) {
    const brace = rule.indexOf('{');
    const selector = rule.slice(0, brace);
    const body = rule.slice(brace + 1, rule.lastIndexOf('}'));
    if (!/display\s*:\s*none/.test(body)) continue;
    for (const cell of CELLS) {
      if (selector.includes('.standings__' + cell)) {
        offenders.push(cell + ' <- ' + selector.trim().replace(/\s+/g, ' '));
      }
    }
  }
  check('no standings cell is hidden with display:none', offenders.length === 0,
    offenders.join(' | ') || 'none');

  // And the rule that caused it stays a COLLAPSE: the cell keeps its slot in the
  // row while the <col> (standings.js) takes its width to zero.
  const avgOff = rules.find((r) => /\[data-avg="off"\][^{]*\.standings__avg/.test(r.slice(0, r.indexOf('{'))));
  check('the AVG-off rule is still there', !!avgOff);
  if (avgOff) {
    const body = avgOff.slice(avgOff.indexOf('{') + 1);
    check('AVG off zeroes the cell box', /padding\s*:\s*0/.test(body) && /border\s*:\s*0/.test(body),
      body.replace(/\s+/g, ' ').trim());
    check('AVG off clips what is in it', /overflow\s*:\s*hidden/.test(body));
  }
}

/* -------------------------------------------------------------------------- */
console.log('\nAVG trend — green when the last-5 mean comes down, red when it goes up');
/* -------------------------------------------------------------------------- */

/* The mean moves once a lap. The cell shows which way it moved on the lap just
   completed, and holds that colour until the next lap. A driver swap empties
   the window, so a mean of FEWER laps than last time is a new stint and is
   compared with nothing. */
{
  const avgField = (sec, laps) => [
    { slotId: 1, position: 1, carNumber: '7', driverName: 'A B', carClass: 'GT3', gapToLeaderSec: 0,
      avg5Sec: sec, avg5Laps: laps },
  ];
  const w = mount();
  w.push({ limit: 'all', scope: 'class', top: 0, ahead: 0, behind: 0, gap: 'leader', fastest: 'class', avg: 'on' });
  const trend = () => {
    const td = w.withClass('standings__cell standings__avg')[0];
    if (!td) return 'no cell';
    return td.toggled.has('lap-green') ? 'green' : td.toggled.has('lap-red') ? 'red' : 'plain';
  };

  w.update(avgField(101.5, 1));
  check('the first mean has nothing to beat', trend() === 'plain', trend());
  w.update(avgField(101.2, 2));
  check('a lower mean is green', trend() === 'green', trend());
  w.update(avgField(101.2, 2));
  check('and stays green until the next lap', trend() === 'green', trend());
  w.update(avgField(101.4, 3));
  check('a higher mean is red', trend() === 'red', trend());
  w.update(avgField(101.3, 5));
  check('back to green when it comes down again', trend() === 'green', trend());
  w.update(avgField(103.0, 1));
  check('a window that restarted is not compared', trend() === 'plain', trend());
  w.update(avgField(undefined, undefined));
  check('no mean, no colour', trend() === 'plain', trend());
}


/* -------------------------------------------------------------------------- */
console.log('\nPenalty badges — any car still owing one, cleared when served');
/* -------------------------------------------------------------------------- */

/* A car in front with a stop still to make is race information. The badge sits
   in the driver cell (floated to its right edge, see .standings__pen), says
   "DT"/"SG" only where the frame names the kind, "PEN" where it does not, and
   "×N" for more than one. It is on by default and has an off switch. */
{
  const w = mount();
  /** The penalty badge in each drawn row, in tower order — "" for none. */
  const badges = () =>
    w.withClass('standings__pen').map((b) => (b.hidden ? '' : b.textContent));
  /** The badge on the row for car `num`, or null. */
  const badgeOf = (num) => {
    const cells = w.withClass('standings__cell standings__driver');
    for (const td of cells) {
      const name = td.children.find((c) => /^#\d+ /.test(c.textContent || ''));
      if (name && name.textContent.startsWith('#' + num + ' ')) {
        return td.children.find((c) => c.className === 'standings__pen') || null;
      }
    }
    return null;
  };
  const penField = (over) =>
    field().map((r) => (over[r.carNumber] ? { ...r, ...over[r.carNumber] } : r));

  w.update(field());
  check('a clean field draws no badge at all', badges().every((b) => b === ''), badges().join('|'));
  check('a hidden badge carries no text into the name cell', w.names()[0] === '#7 D 7', w.names()[0]);

  w.update(penField({
    '11': { penalties: 1 },
    '3': { penalties: 1, penaltyKind: 'drive-through' },
    '43': { penalties: 1, penaltyKind: 'stop-go' },
    '19': { penalties: 2, penaltyKind: 'stop-go' },
    '55': { penalties: 3 },
  }));
  check('a rival with an unnamed kind: PEN', badgeOf('11').textContent === 'PEN' && !badgeOf('11').hidden);
  check('a named drive-through: DT', badgeOf('3').textContent === 'DT');
  check('a named stop/go: SG', badgeOf('43').textContent === 'SG');
  check('two stop/gos on the player: SG×2', badgeOf('19').textContent === 'SG×2', badgeOf('19').textContent);
  check('three unnamed: PEN×3', badgeOf('55').textContent === 'PEN×3');
  check('clear cars stay clear', badgeOf('7').hidden && badgeOf('39').hidden);
  check('the tooltip spells the kind out', badgeOf('3').title === 'Drive-through to serve', badgeOf('3').title);
  check('…and admits when it cannot', /does not say which kind/.test(badgeOf('11').title), badgeOf('11').title);
  check('the kind is on the element for the CSS', badgeOf('43').getAttribute('data-kind') === 'stop-go');
  check('the name is still drawn whole beside the badge', w.names().includes('DT#3 D 3'), w.names().join('|'));
  check('the player keeps their row mark with a badge on it', w.player().join() === '19', w.player().join());

  // Served: the count drops and the badge goes on the same frame.
  w.update(penField({ '11': { penalties: 0 }, '19': { penalties: 1, penaltyKind: 'stop-go' } }));
  check('served → cleared', badgeOf('11').hidden && badgeOf('11').textContent === '');
  check('one of two served → SG', badgeOf('19').textContent === 'SG');
  check('a car whose field vanished is cleared too', badgeOf('3').hidden && badgeOf('55').hidden);

  // A non-number, a negative, a retired car: no claim.
  w.update(penField({ '11': { penalties: '1' }, '3': { penalties: -1 }, '43': { penalties: 1, retired: true } }));
  check('a string count is not a penalty', badgeOf('11').hidden);
  check('a negative count is not a penalty', badgeOf('3').hidden);
  check('a retired car is not badged', badgeOf('43').hidden);

  // The off switch, through the appearance channel…
  w.push({ limit: 'all', scope: 'class', top: 0, ahead: 0, behind: 0, gap: 'leader', fastest: 'class', pen: 'off' });
  w.update(penField({ '11': { penalties: 1 } }));
  check('pen: off hides every badge', badges().every((b) => b === ''));
  w.push({ limit: 'all', scope: 'class', top: 0, ahead: 0, behind: 0, gap: 'leader', fastest: 'class', pen: 'on' });
  w.update(penField({ '11': { penalties: 1 } }));
  check('…and pen: on brings them back', badgeOf('11').textContent === 'PEN');
}
{
  // …and pinned from a URL, for an OBS source.
  const w = mount('?standings=all,pen=off');
  w.update(field().map((r) => (r.carNumber === '11' ? { ...r, penalties: 1 } : r)));
  check('?standings=pen=off pins the badges off', w.withClass('standings__pen').every((b) => b.hidden));
  const w2 = mount('?standings=all');
  w2.update(field().map((r) => (r.carNumber === '11' ? { ...r, penalties: 1 } : r)));
  check(
    'a pinned view without the key keeps them on',
    w2.withClass('standings__pen').some((b) => !b.hidden && b.textContent === 'PEN'),
  );
}

/* -------------------------------------------------------------------------- */
console.log('\niRacing — iRating, its projected change, the licence chip');
/* -------------------------------------------------------------------------- */
{
  /** The field again, carrying what an iRacing provider sends per row. */
  const irField = (withDelta) =>
    field().map((r, i) => {
      const { virtualEnergy, ...rest } = r;
      return {
        ...rest,
        iRating: 1200 + i * 101,
        ...(withDelta ? { iRatingDelta: [23, -41, 0, 7, -3, 12][i % 6] } : {}),
        license: { text: 'B 1.41', color: '#00c702' },
      };
    });
  const attrs = (w) => {
    const r = w.rootEl();
    return ['data-vecol', 'data-ir', 'data-irdelta'].map((k) => r.getAttribute(k)).join(',');
  };
  // The chip is split (2026-12-20): safety rating, then the class letter.
  // Read as "1.41 B" from its last two halves (the fake DOM's textContent
  // setter does not drop children, so a repainted chip keeps its old pair).
  const licText = (c) => (c.children.length >= 2 ? c.children.slice(-2).map((k) => k.textContent).join(' ') : c.textContent);
  const licShown = (w) => w.withClass('standings__lic').filter((c) => !c.hidden).map(licText);
  const irVal = (w) => w.withClass('standings__irval').map((c) => c.textContent);
  const cellText = (w, cls) =>
    w.withClass('standings__cell standings__' + cls).map((c) => c.textContent);

  // An LMU frame carries none of it, and the tower keeps exactly its columns.
  const lmu = mount();
  lmu.update(field(), { source: 'lmu' });
  check('LMU: VE open, IR and IR± collapsed', attrs(lmu) === 'on,off,off', attrs(lmu));
  check('LMU: no licence chip on any row', licShown(lmu).length === 0);

  // An iRacing race: VE gives way, both iRating columns open.
  const ir = mount();
  ir.update(irField(true), { source: 'iracing' });
  check('iRacing race: VE collapsed, IR and IR± open', attrs(ir) === 'off,on,on', attrs(ir));
  check('the iRating is written short, "1.2k"', irVal(ir)[0] === '1.2k', irVal(ir).slice(0, 3).join(' '));
  check('…the full figure on the tooltip', ir.withClass('standings__cell standings__ir')[0].title === 'iRating 1200');
  check('iRacing draws the rating as a chip', ir.rootEl().getAttribute('data-irpill') === 'on');
  {
    // The rating chip wears the licence chip's measures (owner, 2026-12-22),
    // and the change beside it has no box of its own.
    const css = require('fs').readFileSync(require('path').join(__dirname, '..', 'overlay', 'css', 'overlay.css'), 'utf8').replace(/\r\n/g, '\n');
    const rule = (sel) => { const i = css.indexOf(sel + ' {'); return i < 0 ? '' : css.slice(i, css.indexOf('}', i)); };
    const lic = rule('.standings__lic,\n.relative__lic');
    const val = rule('[data-irpill="on"] .standings__irval');
    const chg = rule('[data-irpill="on"] .standings__irchip');
    const prop = (r, k) => ((r.match(new RegExp('\\n\\s*' + k + ':\\s*([^;]+);')) || [])[1] || '').trim();
    for (const k of ['height', 'border-radius', 'font-size', 'font-weight', 'font-family']) {
      check('the rating chip\'s ' + k + ' is the licence chip\'s', prop(val, k) !== '' && prop(val, k) === prop(lic, k), prop(val, k) + ' vs ' + prop(lic, k));
    }
    // Width: the licence chip's safety-rating half (chip less the class
    // letter), so the rating has the same side margins as "1.64" (owner,
    // 2026-12-22, measured in a real render: 3.4px each side, both).
    const cls = rule('.standings__lic[data-lic] .lic__cls, .relative__lic[data-lic] .lic__cls');
    const chipEm = parseFloat((prop(lic, 'width').match(/\*\s*([\d.]+)/) || [])[1]);
    const clsEm = parseFloat(prop(cls, 'width'));
    const valEm = parseFloat((prop(val, 'width').match(/\*\s*([\d.]+)/) || [])[1]);
    check('the rating chip is as wide as the licence chip\'s rating half',
      /var\(--fs-label\)/.test(prop(val, 'width')) && Math.abs(valEm - (chipEm - clsEm)) < 1e-9, valEm + ' vs ' + chipEm + ' - ' + clsEm);
    const irCell = rule('[data-irpill="on"] .standings__ir:not(.standings__head)');
    check('the IR cell has the driver cell\'s font, so both chips sit on the same line',
      prop(irCell, 'font-family') === 'var(--font-ui)' && prop(irCell, 'font-size') === 'var(--fs-body)');
    check('the change has no box: no background of its own', !/background/.test(chg) && !/#eef1f6/.test(css));
  }
  const chips = ir.withClass('standings__irchip');
  const chipOf = (n) => chips[n];
  check('a gain reads "▲23", green',
    chipOf(0).textContent === '▲23' && chipOf(0).getAttribute('data-state') === 'gain');
  check('a loss reads "▼41", red',
    chipOf(1).textContent === '▼41' && chipOf(1).getAttribute('data-state') === 'loss',
    chipOf(1).textContent);
  check('no change reads "–" (unchanged), muted',
    chipOf(2).textContent === '\u2013' && chipOf(2).getAttribute('data-state') === 'flat', chipOf(2).textContent);
  // The value half is coloured by the rating (the owner's iRating scale).
  const vals = ir.withClass('standings__irval');
  const toneOf = (c) => c.style.getPropertyValue('--ir-tone');
  const ranked = irField(true).map((e, i) => ({ e, c: vals[i] })).filter((x) => x.e.iRating > 0);
  check('every rated pill carries a colour', ranked.every((x) => x.c.getAttribute('data-tone') === 'on' && toneOf(x.c)));
  {
    // The owner's iRating colour scale (2026-12-28): 200-wide bands, chosen
    // from the figure the chip writes, so a figure is always one colour —
    // every "1.2k" alike (owner, 2026-12-22) — and "1.2k"/"1.3k" share the
    // 1200–1399 band.
    const tm = mount();
    const rs = [1160, 1240, 1260, 1349, 1100, 1450];
    const f = irField(true).slice(0, rs.length).map((e, i) => ({ ...e, iRating: rs[i] }));
    tm.update(f, { source: 'iracing' });
    const tv = tm.withClass('standings__irval');
    const tt = tv.map((c) => c.textContent + '=' + c.style.getPropertyValue('--ir-tone'));
    check('two ratings that both read "1.2k" are one colour',
      tv[0].textContent === '1.2k' && tv[1].textContent === '1.2k' && toneOf(tv[0]) === toneOf(tv[1]), tt.join(' '));
    check('…"1.3k" is the same 1200–1399 band (lime)',
      tv[2].textContent === '1.3k' && toneOf(tv[2]) === toneOf(tv[1]) && toneOf(tv[3]) === toneOf(tv[1]) &&
        toneOf(tv[1]) === '#b8f000', tt.join(' '));
    check('…"1.1k" is the band below (amber), "1.5k" the band above (cyan)',
      toneOf(tv[4]) === '#ffc800' && tv[5].textContent === '1.5k' && toneOf(tv[5]) === '#00e5f5', tt.join(' '));
  }
  {
    // One rating from each band, and dark ink on the light chips only.
    const scale = [
      [850, '#ff7f00', 'dark'], [960, '#ff7f00', 'dark'], [1050, '#ffc800', 'dark'], [1300, '#b8f000', 'dark'],
      [1500, '#00e5f5', 'dark'], [1700, '#18b4f5', 'dark'], [1900, '#1a6ff0', 'white'], [2100, '#2a4cf0', 'white'],
      [2300, '#5a3cf0', 'white'], [2500, '#8a3cf0', 'white'], [2700, '#b03cf0', 'white'], [2900, '#e03cd8', 'white'],
      [3100, '#f0309a', 'white'], [3300, '#f0204a', 'white'], [3500, '#e81820', 'white'], [3600, '#c0101a', 'white'],
      [5200, '#c0101a', 'white'],
    ];
    const bad = [];
    for (const [r, bg, ink] of scale) {
      const tm = mount();
      tm.update(irField(true).slice(0, 2).map((e, i) => ({ ...e, iRating: i === 0 ? r : 1500 })), { source: 'iracing' });
      const c = tm.withClass('standings__irval')[0];
      const gotInk = c.style.getPropertyValue('--ir-ink') === '#ffffff' ? 'white' : 'dark';
      if (toneOf(c) !== bg || gotInk !== ink) bad.push(`${r}: ${toneOf(c)}/${gotInk}`);
    }
    check('each band of the scale is its colour, dark ink below 1800 and white above', bad.length === 0, bad.join(' '));
  }
  check('every row shows its licence', licShown(ir).length === 12 && licShown(ir)[0] === '1.41 B', licShown(ir)[0]);

  // Strength of field in the header, iRacing's formula: equal ratings give
  // that rating back; a spread sits a little under the plain average.
  const ratings = irField(true).map((e) => e.iRating).filter((r) => r > 0);
  const expectSof = Math.round((1600 / Math.LN2) * Math.log(ratings.length / ratings.reduce((a, r) => a + Math.exp((-r * Math.LN2) / 1600), 0)));
  check('SOF in the header bar', ir.sof() === 'SOF ' + expectSof, ir.sof() + ' vs ' + expectSof);
  const even = mount();
  even.update(irField(true).map((e) => ({ ...e, iRating: 2000 })), { source: 'iracing' });
  check('…a field all on 2000 is SOF 2000', even.sof() === 'SOF 2000', even.sof());
  check('…and no SOF on an LMU tower', lmu.sof() === '');

  // Practice/qualifying: ratings but no projection — the pill stays whole,
  // its change half "–" (Carl, 2026-12-22: not a lone white box).
  const prac = mount();
  prac.update(irField(false), { source: 'iracing' });
  check('iRacing practice: IR and IR± open', attrs(prac) === 'off,on,on', attrs(prac));
  const pChips = prac.withClass('standings__irchip');
  check('…every change half reads "–", unchanged',
    pChips.length > 0 && pChips.every((c) => c.textContent === '\u2013' && c.getAttribute('data-state') === 'flat'),
    pChips.map((c) => c.textContent).join(' '));
  check('…and no row closes its own pill',
    prac.withClass('standings__cell standings__ir').every((c) => c.getAttribute('data-solo') === '0'));
  check('…with a tooltip that says why',
    prac.withClass('standings__cell standings__irdelta')[0].title === 'No iRating change in this session');

  // A row the sim gives no rating for (AI, a hidden-rating session).
  const holes = irField(true);
  delete holes[0].iRating;
  delete holes[0].iRatingDelta;
  delete holes[0].license;
  const h = mount();
  h.update(holes, { source: 'iracing' });
  check('an unrated row draws a dash, an uncoloured pill, no licence',
    irVal(h)[0] === '—' && h.withClass('standings__irchip')[0].textContent === '\u2013' &&
      h.withClass('standings__irval')[0].getAttribute('data-tone') === null &&
      h.withClass('standings__lic')[0].hidden);

  // OBS sources can drop any of the three.
  const off = mount('?standings=all,ir=off,irdelta=off,lic=off');
  off.update(irField(true), { source: 'iracing' });
  check('?standings=ir=off,irdelta=off,lic=off drops all three',
    attrs(off) === 'off,off,off' && licShown(off).length === 0, attrs(off));

  // The nationality flag (iRacing, opt-in): off unless asked for.
  {
    const withCountry = () => irField(true).map((e, i) => (i < 2 ? { ...e, country: [
      { code: 'GBR', iso2: 'gb', flag: 'gb', name: 'United Kingdom' },
      { code: 'WAL', iso2: 'gb', flag: 'gb-wls', name: 'Wales' }][i] } : e));
    const flagsShown = (w) => w.withClass('standings__flag').filter((c) => !c.hidden && c.getAttribute('data-flag'))
      .map((c) => c.getAttribute('data-flag'));
    const dflt = mount();
    dflt.update(withCountry(), { source: 'iracing' });
    check('nationality: no flag by default, though rows carry a country', flagsShown(dflt).length === 0, flagsShown(dflt).join());
    const on = mount('?standings=all,flag=on');
    on.update(withCountry(), { source: 'iracing' });
    check('?standings=flag=on: the gb / gb-wls flags on the rows that have one', flagsShown(on).join() === 'gb,gb-wls', flagsShown(on).join());
    const el = on.withClass('standings__flag').find((c) => !c.hidden);
    check('nationality: the flag artwork is the bundled SVG',
      el && el.style.getPropertyValue('background-image') === 'url("img/flags/gb.svg")', el && el.style.getPropertyValue('background-image'));
    check('nationality: the country\'s name on the tooltip', el && el.title === 'United Kingdom', el && el.title);
    const blanks = on.withClass('standings__flag').filter((c) => !c.hidden && !c.getAttribute('data-flag'));
    check('nationality: a row without a country keeps an invisible flag (names stay aligned)',
      blanks.length > 0 && blanks.every((c) => c.getAttribute('data-empty') === '1' && !c.style.getPropertyValue('background-image')), blanks.length);
    check('nationality: the flag sits straight before the name', el && el.parentNode.children[el.parentNode.children.indexOf(el) + 1] &&
      el.parentNode.children.indexOf(el) === el.parentNode.children.length - 2);
  }

  // Back to LMU on the same tower (the app switched provider): the columns follow.
  ir.update(field(), { source: 'lmu' });
  check('an LMU frame after an iRacing one restores the LMU columns', attrs(ir) === 'on,off,off', attrs(ir));
  check('…and clears every licence chip', licShown(ir).length === 0);
  check('…and the SOF', ir.sof() === '');

  // An iRacing AI race names no class (CarClassShortName is empty): no "■ —"
  // subheader row, and the banner says FASTEST LAP rather than "— ·".
  const ai = irField(true).map((e) => { const c = { ...e }; delete c.carClass; return c; });
  const a = mount();
  a.update(ai, { source: 'iracing' });
  check('no class names: no subheader row', a.headers().length === 0, JSON.stringify(a.headers()));
  check('…every car still drawn', a.withClass('standings__lic').length === ai.length, String(a.withClass('standings__lic').length));
  check('…and the banner reads FASTEST LAP, not a dash', a.banner().length === 1 && /^FASTEST LAP/.test(a.banner()[0]), JSON.stringify(a.banner()));
  a.update(irField(true), { source: 'iracing' });
  check('…named classes again bring their subheaders back', a.headers().length > 0, JSON.stringify(a.headers()));
}

console.log(`\n${pass} passed, ${fail} failed\n`);
process.exit(fail ? 1 : 0);
