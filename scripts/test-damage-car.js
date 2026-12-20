#!/usr/bin/env node
/**
 * The Damage widget's car design (2026-12-20): `?damage=car` / the card's
 * Design dropdown. Pinned:
 *
 *  1. the catalog and WIDGET_MODES agree, 'list' first (the original bars stay
 *     the default, so nobody's layout changes);
 *  2. LMU: the bodywork carries the AERO grade and each corner's wishbones its
 *     SUSP grade, the same grades the bars use; the wheels carry tread on the
 *     tyre widget's buckets; a clean car is grey, never green-for-healthy;
 *  3. iRacing: one tint for the whole car from the repair state (iRacing has no
 *     per-part damage), no suspension figure invented, the last hit drawn on the
 *     side it landed with its side named in words, and the caption saying what
 *     the drawing cannot know;
 *  4. switching: the dropdown flips the design live, `?damage=` pins a source
 *     against it, and the list design's LAST HIT row names the side too.
 *
 * The widget is loaded in a vm sandbox against a DOM stub (the
 * test-irpit-tyres bargain); electron/main.js is read as text.
 *
 * Run: `npm run test:damage-car`.
 */
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const root = path.join(__dirname, '..');
let pass = 0;
let fail = 0;
const check = (name, ok, detail) => {
  console.log((ok ? '  PASS  ' : '  FAIL  ') + name + (!ok && detail !== undefined ? '   [' + detail + ']' : ''));
  ok ? pass++ : fail++;
};

/* -------------------------------------------------------------------------- */
console.log('\n1) the catalog and WIDGET_MODES');
{
  const main = fs.readFileSync(path.join(root, 'electron', 'main.js'), 'utf8');
  const cat = /\{\s*id: 'damage',[\s\S]*?designs: \[([\s\S]*?)\],\s*\},/.exec(main);
  const ids = cat ? [...cat[1].matchAll(/id: '([a-z0-9]+)'/g)].map((m) => m[1]) : [];
  check("catalog designs are ['list', 'car']", ids.join(',') === 'list,car', ids.join(','));
  check("WIDGET_MODES.damage = ['list', 'car'] (list first = the default)", /damage: \['list', 'car'\]/.test(main));
}

/* -------------------------------------------------------------------------- */
/*  DOM stub                                                                    */
/* -------------------------------------------------------------------------- */

function el(tag) {
  const node = {
    tagName: tag,
    className: '',
    textContent: '',
    _html: '',
    hidden: false,
    children: [],
    attrs: {},
    style: { setProperty() {} },
    parentElement: null,
    appendChild(c) {
      c.parentElement = this;
      this.children.push(c);
      return c;
    },
    setAttribute(k, v) {
      this.attrs[k] = String(v);
      if (k === 'class') this.className = String(v);
    },
    getAttribute(k) {
      return Object.prototype.hasOwnProperty.call(this.attrs, k) ? this.attrs[k] : null;
    },
    removeAttribute(k) {
      delete this.attrs[k];
    },
    addEventListener() {},
    querySelector(sel) {
      return find(this, sel)[0] || null;
    },
    querySelectorAll(sel) {
      return find(this, sel);
    },
  };
  Object.defineProperty(node, 'innerHTML', {
    get() {
      return this._html;
    },
    set(v) {
      this._html = v;
      this.children = [];
    },
  });
  return node;
}

function matches(n, sel) {
  const role = /^\[data-role="([^"]+)"\]$/.exec(sel);
  if (role) return n.attrs['data-role'] === role[1];
  if (sel[0] === '.') return (' ' + n.className + ' ').indexOf(' ' + sel.slice(1) + ' ') >= 0;
  return false;
}

function find(n, sel, out = []) {
  for (const c of n.children) {
    if (matches(c, sel)) out.push(c);
    find(c, sel, out);
  }
  return out;
}

/** Visible = neither it nor any ancestor is hidden or display:none. */
function visible(n) {
  for (let p = n; p; p = p.parentElement) {
    if (p.hidden || p.style.display === 'none') return false;
  }
  return true;
}

/**
 * A fresh widget instance: its root, a frame pusher, and the mode setter the
 * appearance channel would call.
 */
function load(search) {
  let def = null;
  let modeCb = null;
  const sandbox = {
    window: {
      location: { search },
      ApexOverlay: {
        registerWidget(name, d) {
          if (name === 'damage') def = d;
        },
      },
      ApexAppearance: {
        onModes(cb) {
          modeCb = cb;
          cb({});
        },
      },
    },
    document: {
      createElement: el,
      createElementNS: (_ns, tag) => el(tag),
    },
    localStorage: { getItem: () => null, setItem() {} },
    URLSearchParams,
    Date,
    Math,
    isFinite,
    String,
    Number,
    Array,
    Object,
    console,
  };
  sandbox.window.document = sandbox.document;
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(path.join(root, 'overlay', 'js', 'widgets', 'damage.js'), 'utf8'), sandbox);

  const rootEl = el('section');
  const meta = el('span');
  meta.setAttribute('data-role', 'meta');
  const mount = el('div');
  mount.setAttribute('data-role', 'mount');
  rootEl.appendChild(meta);
  rootEl.appendChild(mount);
  const ctx = {};
  def.init(rootEl, ctx);
  return {
    root: rootEl,
    push: (frame) => def.update(frame, ctx),
    mode: (m) => modeCb && modeCb(m),
    q: (sel) => rootEl.querySelector(sel),
    qa: (sel) => rootEl.querySelectorAll(sel),
  };
}

const tyres = (w, extra) =>
  Object.assign(
    {
      frontLeft: { tempC: 80, wear: w[0] },
      frontRight: { tempC: 80, wear: w[1] },
      rearLeft: { tempC: 80, wear: w[2] },
      rearRight: { tempC: 80, wear: w[3] },
    },
    extra || {},
  );

const lmuFrame = (dmg, wear) => ({
  source: 'lmu',
  connected: true,
  player: {
    tyres: tyres(wear),
    damage: Object.assign(
      {
        aero: 0,
        suspension: [0, 0, 0, 0],
        hasDamage: false,
        grades: { aero: 'none', suspension: ['none', 'none', 'none', 'none'] },
        repairSeconds: -1,
        stopLengthSeconds: -1,
        tyreChangeSeconds: -1,
        tyreCornersSelected: 0,
        randomDelayMaxSeconds: -1,
        repairSelection: 'all',
        brakeThicknessMm: [-1, -1, -1, -1],
      },
      dmg,
    ),
  },
});

const irFrame = (repair, extraTyres) => ({
  source: 'iracing',
  connected: true,
  player: {
    tyres: tyres([0.88, 0.91, 0.79, 0.83], extraTyres),
    repair: Object.assign(
      {
        required: 'none',
        meatball: false,
        repairSec: -1,
        optionalRepairSec: -1,
        fastRepairsLeft: 1,
        fastRepairsUsed: 0,
        fastRepairQueued: false,
        towSec: 0,
      },
      repair,
    ),
    pitService: { items: [] },
  },
});

/** The car's pieces, in wheel order where it has one. */
function carParts(w) {
  return {
    car: w.q('.damage__car'),
    body: w.q('.damage__car-body'),
    susp: w.qa('.damage__car-susp'),
    wheels: w.qa('.damage__car-wheel'),
    corners: w.qa('.damage__corner'),
    hit: w.q('.damage__car-hit'),
    foot: w.q('.damage__car-foot'),
    note: w.q('.damage__car-note'),
  };
}

/* -------------------------------------------------------------------------- */
console.log('\n2) LMU on the car');
{
  const w = load('?w=damage&damage=car');
  const c = carParts(w);
  w.push(
    lmuFrame(
      {
        aero: 0.184,
        suspension: [0.42, 0, 0.06, 0],
        hasDamage: true,
        grades: { aero: 'minor', suspension: ['major', 'none', 'minor', 'none'] },
      },
      [0.71, 0.66, 0.38, 0.12],
    ),
  );
  check('car shown, bars hidden', visible(c.car) && w.qa('.damage__row').every((r) => !visible(r)));
  check('bodywork = the AERO grade (minor)', c.body.getAttribute('data-state') === 'minor', c.body.getAttribute('data-state'));
  check(
    'wishbones = each corner\'s SUSP grade',
    c.susp.map((s) => s.getAttribute('data-state')).join(',') === 'major,none,minor,none',
    c.susp.map((s) => s.getAttribute('data-state')).join(','),
  );
  const [fl, , rl, rr] = c.corners;
  check('FL reads SUSP 42%', fl.children[1].textContent === 'SUSP 42%', fl.children[1].textContent);
  check('an undamaged corner reads SUSP OK, not 0%', c.corners[1].children[1].textContent === 'SUSP OK');
  check(
    'wheels on the tyre buckets: 71% good, 38% low, 12% crit',
    c.wheels.map((x) => x.getAttribute('data-wear')).join(',') === 'good,good,low,crit',
    c.wheels.map((x) => x.getAttribute('data-wear')).join(','),
  );
  check('RR reads TYRE 12%, flagged crit', rr.children[2].textContent === 'TYRE 12%' && rr.children[2].getAttribute('data-wear') === 'crit');
  check('RL suspension line coloured minor', rl.children[1].getAttribute('data-state') === 'minor');
  check('caption: AERO 18.4%', c.foot.children[0].textContent === 'AERO' && c.foot.children[2].textContent === '18.4%', c.foot.children[2].textContent);
  check('no hit arrow on LMU (no impact source there)', c.hit.style.display === 'none');
  check('no iRacing caveat on LMU', !visible(c.note));

  w.push(lmuFrame({}, [-1, -1, -1, -1]));
  check('clean car: bodywork and wishbones grey ("none")', c.body.getAttribute('data-state') === 'none' && c.susp.every((s) => s.getAttribute('data-state') === 'none'));
  check('no wear published: wheels unknown, TYRE —', c.wheels.every((x) => x.getAttribute('data-wear') === 'unknown') && c.corners[0].children[2].textContent === 'TYRE —');
  check('clean caption: AERO OK', c.foot.children[2].textContent === 'OK');

  w.push({ source: 'lmu', connected: true, player: {} });
  check('no repair screen yet: car drawn as unknown, not as clean', c.body.getAttribute('data-state') === 'unknown');
}

/* -------------------------------------------------------------------------- */
console.log('\n3) iRacing on the car');
{
  const w = load('?w=damage&damage=car');
  const c = carParts(w);
  w.push(irFrame({ required: 'mandatory', meatball: true, lastImpactG: 10.8, msSinceImpact: 8000, lastImpactDeg: 313 }, { readingAgeSec: 640 }));
  check('car shown', visible(c.car));
  check('mandatory repair tints the whole car red (major)', c.body.getAttribute('data-state') === 'major');
  check('no suspension figure invented: SUSP lines hidden', c.corners.every((k) => k.children[1].hidden));
  check('wishbones left grey-unknown', c.susp.every((s) => s.getAttribute('data-state') === 'unknown'));
  check('the hit arrow is drawn, in alarm colour while fresh', c.hit.style.display === '' && c.hit.getAttribute('data-fresh') === 'true');
  const line = c.hit.children[0];
  const tipX = Number(line.getAttribute('x2'));
  const tipY = Number(line.getAttribute('y2'));
  check('313° lands on the front-left of the car', tipX < 50 && tipY < 30, tipX + ',' + tipY);
  check('caption: LAST HIT 10.8 g, front-left · 8s ago', c.foot.children[0].textContent === 'LAST HIT' && c.foot.children[2].textContent === '10.8 g' && c.foot.children[1].textContent === 'front-left · 8s ago', c.foot.children[1].textContent);
  check('caveat: repairs, not which part; tyres are the last pit reading', visible(c.note) && /not which part/.test(c.note.textContent) && /last pit reading/.test(c.note.textContent), c.note.textContent);
  const hitRow = w.qa('.damage__tyre').find((r) => r.children[0] && r.children[0].textContent === 'LAST HIT' && r !== c.foot);
  check('the list LAST HIT row is not repeated under the car', hitRow && !visible(hitRow));

  w.push(irFrame({ required: 'optional', lastImpactG: 6.1, msSinceImpact: 240000, lastImpactDeg: 180 }));
  check('optional repair: amber (minor)', c.body.getAttribute('data-state') === 'minor');
  check('an old hit fades to a record', c.hit.getAttribute('data-fresh') === 'false');
  const l2 = c.hit.children[0];
  check('180° is drawn behind the car', Math.abs(Number(l2.getAttribute('x2')) - 50) < 1 && Number(l2.getAttribute('y2')) > 190, l2.getAttribute('x2') + ',' + l2.getAttribute('y2'));
  check('no readingAgeSec: the tyre clause goes', !/last pit reading/.test(c.note.textContent));

  w.push(irFrame({ lastImpactG: 5.2, msSinceImpact: 3000 }));
  check('a hit with no side (vertical): no arrow, caption without a side', c.hit.style.display === 'none' && c.foot.children[1].textContent === '3s ago', c.foot.children[1].textContent);

  w.push(irFrame({}));
  check('no hit this session: LAST HIT none, car grey', c.foot.children[2].textContent === 'none' && c.body.getAttribute('data-state') === 'none');
}

/* -------------------------------------------------------------------------- */
console.log('\n4) switching designs');
{
  const w = load('?w=damage');
  const c = carParts(w);
  const frame = irFrame({ required: 'optional', lastImpactG: 7.3, msSinceImpact: 12000, lastImpactDeg: 90 });
  w.push(frame);
  check('default is the list: car hidden', !visible(c.car));
  const hitRow = w.qa('.damage__tyre').find((r) => r.children[0] && r.children[0].textContent === 'LAST HIT' && r !== c.foot);
  check('list LAST HIT row names the side', visible(hitRow) && hitRow.children[1].textContent === 'right · 12s ago', hitRow.children[1].textContent);

  w.mode({ damage: 'car' });
  w.push(frame);
  check('the card dropdown switches to the car live', visible(c.car) && !visible(hitRow));
  check('and paints it straight away', c.body.getAttribute('data-state') === 'minor' && c.hit.style.display === '');

  w.mode({});
  w.push(frame);
  check('dropdown back to the first option: list again', !visible(c.car) && visible(hitRow));

  const lmu = load('?w=damage');
  const lc = carParts(lmu);
  lmu.push(lmuFrame({ aero: 0.2, hasDamage: true, grades: { aero: 'minor', suspension: ['none', 'none', 'none', 'none'] } }, [1, 1, 1, 1]));
  check('LMU list: bars shown', lmu.qa('.damage__row').every((r) => visible(r)) && !visible(lc.car));
  lmu.mode({ damage: 'car' });
  lmu.push(lmuFrame({ aero: 0.2, hasDamage: true, grades: { aero: 'minor', suspension: ['none', 'none', 'none', 'none'] } }, [1, 1, 1, 1]));
  check('LMU car: bars hidden, car shown', lmu.qa('.damage__row').every((r) => !visible(r)) && visible(lc.car));

  const pinned = load('?w=damage&damage=list');
  pinned.mode({ damage: 'car' });
  pinned.push(frame);
  check('?damage=list pins the source against the dropdown', !visible(carParts(pinned).car));

  const off = load('?w=damage&damage=car&dmg=off');
  off.push(frame);
  check('?dmg=off: no car either (it is the components view)', off.q('.damage__car') === null);

  const brakes = load('?w=damage&damage=car&brakes=on');
  brakes.push(lmuFrame({ brakeThicknessMm: [32, 33, 30, 30] }, [1, 1, 1, 1]));
  check('brakes mode still renders beside the car', visible(carParts(brakes).car) && brakes.qa('.damage__row').some((r) => visible(r)));
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
