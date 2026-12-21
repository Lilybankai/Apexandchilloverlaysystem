/**
 * scripts/damage-widget-harness.js — the Damage widget in a stub DOM.
 * -----------------------------------------------------------------------------
 * Loads overlay/js/widgets/damage.js into a vm with just enough DOM to run it,
 * and builds LMU / iRacing frames to push through it. Shared by
 * test-damage-car.js and test-damage-ir-figures.js.
 */
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const root = path.join(__dirname, '..');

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

module.exports = { load, visible, tyres, lmuFrame, irFrame, carParts };
