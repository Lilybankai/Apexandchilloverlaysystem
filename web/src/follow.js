/**
 * follow.js — the page behind a driver's guest link (follow.html#<token>).
 * -----------------------------------------------------------------------------
 * For people who have never seen a sim: what place, what is happening, where the
 * car is. No account and nothing stored. One anonymous call, guest_follow
 * (supabase/migrations/0060_guest_links.sql), which sends only what a guest may
 * see, so there is nothing here to hide.
 *
 * The token stays in the URL fragment: browsers never send that part to a
 * server. It leaves only in the body of the one call.
 *
 * All text from the server is set with textContent.
 *
 * `?demo=1` loads dev/follow-demo.js and never touches the network.
 * `&state=pits|lost|handed|finished|waiting|ended|grid|practice` picks a moment.
 */
(function (root) {
  'use strict';

  const SUPABASE_URL = 'https://svtyxuhbsbbodsecbnsc.supabase.co';
  const SUPABASE_KEY = 'sb_publishable_Q-0gsoTW_r-AzgKQ6NqNSQ_vGegMK8w';

  const LIVE_MS = 2500;
  /** The map runs this far behind, so there is always a next position to glide to. */
  const MAP_DELAY_MS = 4500;
  /** Quieter than this and the page says so. */
  const QUIET_SEC = 12;

  /* ------------------------------------------------------------------------ */
  /*  Words and sums (pure: mobile/tests/guest.test.ts)                       */
  /* ------------------------------------------------------------------------ */

  const isNum = (n) => typeof n === 'number' && Number.isFinite(n);
  const two = (n) => String(n).padStart(2, '0');

  function ordinal(n) {
    const v = n % 100;
    return v >= 11 && v <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] || 'th';
  }
  const nth = (n) => `${n}${ordinal(n)}`;

  function lapTime(sec) {
    if (!isNum(sec) || sec <= 0) return '';
    const ms = Math.round(sec * 1000);
    const m = Math.floor(ms / 60000);
    const s = ((ms % 60000) / 1000).toFixed(3);
    return m ? `${m}:${s.padStart(6, '0')}` : s;
  }
  function clock(sec) {
    const t = Math.max(0, Math.floor(sec));
    const h = Math.floor(t / 3600);
    const m = Math.floor((t % 3600) / 60);
    return h ? `${h}:${two(m)}:${two(t % 60)}` : `${m}:${two(t % 60)}`;
  }
  /** "40 s", "3 min", "2 h": how long there has been no news. */
  function howLong(sec) {
    if (sec < 90) return `${Math.round(sec)} s`;
    if (sec < 5400) return `${Math.round(sec / 60)} min`;
    return `${Math.round(sec / 3600)} h`;
  }
  /** "HYPERCAR" shouts; "LMGT3" is a name. */
  const className = (c) => (/^[A-Z]{6,}$/.test(c || '') ? c[0] + c.slice(1).toLowerCase() : c || '');
  const seconds = (n) => `${n.toFixed(1)} ${n.toFixed(1) === '1.0' ? 'second' : 'seconds'}`;
  const laps = (n) => `${n} ${n === 1 ? 'lap' : 'laps'}`;

  /** The place worth shouting about: in class, or overall when class is unknown. */
  function placeOf(car) {
    if (!car) return null;
    if (isNum(car.class_pos)) return { n: car.class_pos, where: 'in class' };
    if (isNum(car.pos)) return { n: car.pos, where: 'overall' };
    return null;
  }

  /** One sentence for somebody who has never watched a race. */
  function story(car, name) {
    const p = placeOf(car);
    if (car.type !== 'race') {
      const so = p ? ` The order is by fastest lap so far, and ${name} is ${nth(p.n)}.` : '';
      if (car.type === 'qualifying') return `Qualifying. The fastest lap decides who starts the race in front.${so}`;
      return `Practice, before it counts.${so}`;
    }
    if (!car.started) return p ? `The race is about to start. ${name} lines up ${nth(p.n)} ${p.where}.` : 'The race is about to start.';
    if (car.in_pit) return `${name} is in the pits. Stops are part of racing: a place or two may slip here and come back later.`;
    const a = car.ahead && car.ahead.sec;
    const b = car.behind && car.behind.sec;
    const nearA = isNum(a) && a < 1.5;
    const nearB = isNum(b) && b < 1.5;
    if (nearA && nearB) return `${name} is in a close fight, with one car right in front and another right behind.`;
    if (nearA && p && p.n > 1) return `${name} is right behind the car in front, fighting for ${nth(p.n - 1)}.`;
    if (nearB) return `A car is right behind ${name}, trying to get past.`;
    if (p && p.n === 1) return isNum(b) ? `${name} is leading the class, ${seconds(b)} clear of the next car.` : `${name} is leading the class.`;
    if (p && isNum(a)) return `${name} is ${seconds(a)} behind the car in ${nth(p.n - 1)}.`;
    if (p && car.ahead && isNum(car.ahead.laps)) return `The car in ${nth(p.n - 1)} is ${laps(car.ahead.laps)} further on.`;
    return `${name} is out on track.`;
  }

  /**
   * What the page shows for a read. `age` is seconds since the car was last heard
   * from, now; `trouble` is this browser failing to reach us.
   *
   * view: live | quiet | resting (a big line instead of a big number) | finished | ended
   */
  function describe(d, age, trouble) {
    const name = d.driver || 'The driver';
    const car = d.car;
    const p = placeOf(car);
    if (d.state === 'ended') {
      return { view: 'ended', big: 'This link has ended', line: 'Links stop working after the race, after a day, or when the driver switches them off. Ask for a new one to carry on watching.', say: 'This link has ended' };
    }
    if (d.state === 'finished') {
      const over = car && isNum(car.pos) && isNum(car.class_pos) ? `, ${nth(car.pos)} overall` : '';
      const did = car && isNum(car.laps) ? `, after ${laps(car.laps)}` : '';
      return { view: 'finished', pill: 'Finished', place: p, line: `The race has finished. ${name} came home ${p ? nth(p.n) : ''} ${p ? p.where : ''}${over}${did}.`.replace(/ +/g, ' '), say: `The race has finished${p ? `: ${nth(p.n)} ${p.where}` : ''}` };
    }
    if (d.state === 'handed_over') {
      return { view: 'resting', pill: 'Driver change', big: 'Handed over to a teammate', line: `Drivers share the car in this race. This page follows ${name} only, so it rests now and picks up again when ${name} is back at the wheel.${p ? ` ${name} got out ${nth(p.n)} ${p.where}.` : ''}`, say: 'Handed over to a teammate' };
    }
    if (d.state !== 'live' || !car) {
      return isNum(d.age)
        ? { view: 'resting', pill: 'Waiting', big: 'Nothing new for a while', line: `The last news from ${name} was ${howLong(age)} ago. They may have stopped for now. If they go back out, this page carries on by itself.`, say: `No news from ${name}` }
        : { view: 'resting', pill: 'Waiting', big: 'Not on track yet', line: `Leave this page open. It starts by itself when ${name} drives out.`, say: `${name} is not on track yet` };
    }
    if (trouble) return { view: 'quiet', pill: 'Reconnecting', place: p, big: '', line: 'We cannot reach Apex. Check your internet connection. This page keeps trying.', say: 'Connection lost' };
    if (age > QUIET_SEC) return { view: 'quiet', pill: 'No signal', place: p, line: `Back soon, no signal for ${howLong(age)}. This is how things stood when we last heard from ${name}.`, say: 'No signal. Back soon' };
    return { view: 'live', pill: 'Live', place: p, line: story(car, name), say: `${name} is ${p ? `${nth(p.n)} ${p.where}` : 'on track'}${car.in_pit ? ', in the pits' : ''}` };
  }

  /** How the last lap compares, in words. */
  function lapNote(car) {
    if (!isNum(car.last_sec) || !isNum(car.best_sec)) return null;
    const off = car.last_sec - car.best_sec;
    return off < 0.0005 ? { text: 'Their best so far', best: true } : { text: `${off.toFixed(1)} s slower than their best`, best: false };
  }

  /** Milliseconds to the next read, or null to stop asking. */
  function nextRead(d, o) {
    if (d && d.state === 'ended') return null;
    if (o.fails) return Math.min(60000, LIVE_MS * 2 ** Math.min(o.fails, 5));
    const base = !d ? LIVE_MS : d.state === 'finished' ? 60000 : d.state !== 'live' || o.age > 60 ? 10000 : LIVE_MS;
    return o.hidden ? Math.max(15000, base) : base;
  }

  /** Which way a gap is going, over the last minute or so. */
  class Trend {
    constructor() { this.s = []; }
    add(t, sec) {
      const last = this.s[this.s.length - 1];
      if (!isNum(sec)) { this.s = []; return; }
      if (last && t - last.t < 200) return;
      // Somebody stopped or changed places: a new story.
      if (last && (Math.abs(sec - last.sec) > 3 || t - last.t > 30000)) this.s = [];
      this.s.push({ t, sec });
      while (t - this.s[0].t > 75000) this.s.shift();
    }
    get way() {
      const a = this.s[0];
      const b = this.s[this.s.length - 1];
      if (!a || b.t - a.t < 20000) return 0;
      const d = b.sec - a.sec;
      return d < -0.3 ? -1 : d > 0.3 ? 1 : 0;
    }
  }

  /**
   * Where every car is between two reads. Dots carry no names, so they are
   * matched by order; when that stops making sense the car jumps rather than
   * sliding across the infield.
   */
  class Glide {
    constructor() { this.reads = []; }
    add(t, cars) {
      const last = this.reads[this.reads.length - 1];
      if (last && t - last.t < 200) return;
      const me = cars.findIndex((c) => c.me);
      if (last && (last.cars.length !== cars.length || last.me !== me)) this.reads = [];
      this.reads.push({ t, cars, me });
      if (this.reads.length > 8) this.reads.shift();
    }
    at(t) {
      const r = this.reads;
      if (!r.length) return [];
      let i = r.length - 1;
      while (i > 0 && r[i].t > t) i--;
      const a = r[i];
      const b = r[i + 1];
      if (!b || t <= a.t) return a.cars;
      const k = (t - a.t) / (b.t - a.t);
      return a.cars.map((c, n) => Glide.between(c, b.cars[n], k));
    }
    static between(a, b, k) {
      const out = { ...a };
      if (isNum(a.f) && isNum(b.f)) {
        let d = b.f - a.f;
        d -= Math.round(d);
        if (d < -0.01 || d > 0.3) return k < 0.5 ? a : b;
        out.f = (a.f + d * k + 1) % 1;
      }
      if (isNum(a.x) && isNum(b.x) && isNum(a.z) && isNum(b.z)) {
        out.x = a.x + (b.x - a.x) * k;
        out.z = a.z + (b.z - a.z) * k;
      }
      return out;
    }
  }

  /** Fits [x, z, x, z ...] into a box. Z is flipped, or every circuit is its own mirror image. */
  function fit(pts, w, h, margin) {
    const n = pts.length / 2;
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    for (let i = 0; i < n; i++) {
      x0 = Math.min(x0, pts[i * 2]); x1 = Math.max(x1, pts[i * 2]);
      z0 = Math.min(z0, pts[i * 2 + 1]); z1 = Math.max(z1, pts[i * 2 + 1]);
    }
    const k = Math.min((w - margin * 2) / Math.max(1, x1 - x0), (h - margin * 2) / Math.max(1, z1 - z0));
    const ox = (w - (x1 - x0) * k) / 2;
    const oy = (h - (z1 - z0) * k) / 2;
    const at = (x, z) => [ox + (x - x0) * k, oy + (z1 - z) * k];
    const on = (f) => {
      const t = (((f % 1) + 1) % 1) * n;
      const i = Math.floor(t) % n;
      const j = (i + 1) % n;
      const m = t - Math.floor(t);
      return at(pts[i * 2] + (pts[j * 2] - pts[i * 2]) * m, pts[i * 2 + 1] + (pts[j * 2 + 1] - pts[i * 2 + 1]) * m);
    };
    return { at, on, n };
  }

  root.ApexFollow = { describe, story, placeOf, lapNote, lapTime, clock, howLong, className, nextRead, Trend, Glide, fit };
  if (typeof document === 'undefined') return;

  /* ------------------------------------------------------------------------ */
  /*  The page                                                                */
  /* ------------------------------------------------------------------------ */

  const query = new URLSearchParams(location.search);
  const DEMO = query.get('demo') === '1';
  const STILL = matchMedia('(prefers-reduced-motion: reduce)');
  const $ = (id) => document.getElementById(id);
  function text(el, s) {
    if (el.textContent !== s) el.textContent = s;
  }
  function token() {
    const t = location.hash.slice(1);
    return /^[A-Za-z0-9_-]{32}$/.test(t) ? t : null;
  }

  let data = null;
  let heardAt = 0; // this browser's clock when the car was last heard from
  let map = null;
  let fails = 0;
  let timer = 0;
  let asking = false;
  const glide = new Glide();
  const trends = { ahead: new Trend(), behind: new Trend() };
  let lastPlace = null;

  async function read() {
    if (DEMO) return root.ApexFollowDemo.read(query.get('state'), map && map.rev);
    const stop = new AbortController();
    const t = setTimeout(() => stop.abort(), 10000);
    try {
      const res = await fetch(`${SUPABASE_URL}/rest/v1/rpc/guest_follow`, {
        method: 'POST',
        headers: { apikey: SUPABASE_KEY, 'Content-Type': 'application/json' },
        body: JSON.stringify({ p_token: token(), p_map: map && map.rev }),
        cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer', signal: stop.signal,
      });
      if (!res.ok) throw new Error(`guest_follow ${res.status}`);
      return await res.json();
    } finally {
      clearTimeout(t);
    }
  }

  const ageNow = () => (heardAt ? (Date.now() - heardAt) / 1000 : 0);

  function take(d) {
    // The result outlives the link for as long as the page is open.
    if (d.state === 'ended' && data && data.state === 'finished') { data = { ...data, over: true }; return; }
    data = d;
    if (isNum(d.age)) heardAt = Date.now() - d.age * 1000;
    if (d.map && Array.isArray(d.map.pts)) { map = d.map; drawTrack(); }
    if (d.state !== 'live' || !d.car) return;
    // A different circuit: the old outline is wrong from this moment.
    if (map && d.car.map !== map.rev) { map = null; drawTrack(); }
    glide.add(heardAt, d.car.cars || []);
    const p = placeOf(d.car);
    if (p && p.n !== lastPlace) { trends.ahead = new Trend(); trends.behind = new Trend(); lastPlace = p.n; }
    for (const side of ['ahead', 'behind']) trends[side].add(heardAt, d.car[side] && d.car[side].sec);
  }

  async function tick() {
    clearTimeout(timer);
    if (asking) return;
    asking = true;
    try {
      take(await read());
      fails = 0;
    } catch {
      fails++;
    }
    asking = false;
    paint();
    if (STILL.matches) drawCars(true);
    const wait = data && data.over ? null : nextRead(data, { fails, age: ageNow(), hidden: document.hidden });
    // Spread out, so a crowd that lost us together does not come back together.
    if (wait !== null) timer = setTimeout(tick, wait * (fails ? 0.8 + Math.random() * 0.4 : 1));
  }

  /* ---- words and numbers ---- */

  let saidKey = '';
  let saidAt = 0;
  /** For screen readers: only a change, and never more than one every 20 s. */
  function say(s) {
    if (s === saidKey || Date.now() - saidAt < 20000) return;
    saidKey = s;
    saidAt = Date.now();
    text($('say'), s);
  }

  function fact(id, value, note, label) {
    const [dt, dd, em] = $(id).children;
    if (label) text(dt, label);
    text(dd, value || '–');
    text(em, note || '');
  }

  function gapSide(id, gap, name) {
    const [b, span, em] = $(id).children;
    const way = trends[id].way;
    const ahead = id === 'ahead';
    text(b, !gap ? '–' : isNum(gap.sec) ? `${gap.sec.toFixed(1)} s` : laps(gap.laps));
    text(span, gap ? (ahead ? 'to the car ahead' : 'to the car behind') : ahead ? 'nobody ahead' : 'nobody behind');
    text(em, !gap || !way ? '' : ahead ? (way < 0 ? `${name} is catching it` : 'It is pulling away') : way < 0 ? 'It is catching up' : `${name} is pulling away`);
    em.dataset.tone = way && (ahead ? way < 0 : way > 0) ? 'good' : 'plain';
    // Close is close; past half a minute it no longer matters how far.
    const sec = gap ? (isNum(gap.sec) ? gap.sec : 99) : null;
    const dot = $(`car-${id}`);
    dot.hidden = sec === null;
    if (sec !== null) dot.style.left = `${50 + (ahead ? 1 : -1) * (7 + 39 * Math.sqrt(Math.min(sec, 30) / 30))}%`;
  }

  function paint() {
    if (!data) {
      if (fails) { document.body.dataset.view = 'ended'; text($('big'), 'We cannot reach Apex'); text($('line'), 'Check your internet connection. This page keeps trying.'); }
      return;
    }
    const age = ageNow();
    const d = describe(data, age, fails > 1);
    const car = data.car;
    document.body.dataset.view = d.view;
    text($('driver'), data.driver || 'Follow the car live');
    text($('number'), car && car.number && d.view !== 'ended' ? `#${car.number}` : '');
    const kind = car && { race: 'Race', qualifying: 'Qualifying', warmup: 'Warm-up', testday: 'Test day', practice: 'Practice' }[car.type];
    text($('race'), car && d.view !== 'resting' ? [kind, car.track].filter(Boolean).join(' at ') : '');
    $('pill').hidden = !d.pill;
    text($('pill-text'), d.pill || '');
    $('place').hidden = !d.place;
    if (d.place) {
      text($('place-n'), String(d.place.n));
      text($('place-th'), ordinal(d.place.n));
      const c = car && d.place.where === 'in class' && className(car.class);
      text($('place-in'), !c ? d.place.where : `in class\n${isNum(car.class_of) && car.class_of >= d.place.n ? `of ${car.class_of} ${c} cars` : c}`);
    }
    text($('big'), d.big || '');
    text($('line'), d.line);
    say(d.say);
    document.title = d.place ? `${nth(d.place.n)} ${d.place.where} | ${data.driver}` : `${data.driver ? `${data.driver} | ` : ''}Apex AIO`;

    const showing = (d.view === 'live' || d.view === 'quiet') && !!car;
    $('road').hidden = !showing || car.type !== 'race' || !car.started || (!car.ahead && !car.behind);
    $('facts').hidden = !(showing || (d.view === 'finished' && car));
    $('map-box').hidden = !showing;
    if (car && !$('facts').hidden) {
      gapSide('ahead', car.ahead, data.driver);
      gapSide('behind', car.behind, data.driver);
      const best = lapNote(car);
      const overall = isNum(car.pos) && isNum(car.class_pos) && car.pos !== car.class_pos ? `${nth(car.pos)} of all cars` : '';
      if (d.view === 'finished') fact('f-left', lapTime(car.best_sec), '', 'Best lap');
      else if (isNum(car.left_sec)) fact('f-left', clock(car.left_sec - (car.started ? age : 0)), '', 'Time left');
      else fact('f-left', isNum(car.laps_left) ? laps(car.laps_left) : '', '', 'Still to go');
      fact('f-last', lapTime(car.last_sec), best && best.text);
      $('f-last').dataset.best = String(!!(best && best.best && car.laps > 1));
      fact('f-laps', isNum(car.laps) ? String(car.laps) : '', '');
      const sky = car.raining ? 'Raining' : car.surface ? car.surface[0].toUpperCase() + car.surface.slice(1) : '';
      fact('f-sky', sky, isNum(car.air_c) ? `${car.air_c}°C outside` : '');
      text($('f-laps').lastElementChild, overall);
    }
    if (data.until && d.view !== 'ended' && !data.over) {
      const u = new Date(data.until);
      const hhmm = u.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
      text($('until'), `This link works until ${hhmm}${u.toDateString() === new Date().toDateString() ? '' : ' tomorrow'} at the latest.`);
    } else text($('until'), '');
  }

  /* ---- the map ---- */

  const svg = $('map');
  const NS = 'http://www.w3.org/2000/svg';
  const TRAIL = 14;
  let view = null; // { on, at, size, dots, me, tag, trail }

  function shape(tag, attrs, parent) {
    const e = document.createElementNS(NS, tag);
    for (const k of Object.keys(attrs)) e.setAttribute(k, attrs[k]);
    parent.appendChild(e);
    return e;
  }

  function drawTrack() {
    svg.replaceChildren();
    view = null;
    text($('map-wait'), map ? '' : 'The map appears once this circuit has been learned.');
    const w = svg.clientWidth;
    const h = svg.clientHeight;
    if (!map || !w || !h) return;
    const size = Math.max(1, Math.min(2.2, Math.min(w, h) / 330));
    const f = fit(map.pts, w, h, 26 * size);
    svg.setAttribute('viewBox', `0 0 ${w} ${h}`);
    let d = '';
    for (let i = 0; i < f.n; i++) {
      const [x, y] = f.at(map.pts[i * 2], map.pts[i * 2 + 1]);
      d += `${i ? 'L' : 'M'}${x.toFixed(1)} ${y.toFixed(1)}`;
    }
    d += 'Z';
    shape('path', { d, class: 'm-edge', 'stroke-width': 11 * size }, svg);
    shape('path', { d, class: 'm-road', 'stroke-width': 7 * size }, svg);
    // The start and finish line, square across the track.
    const [ax, ay] = f.on(0);
    const [bx, by] = f.on(0.004);
    const len = Math.hypot(bx - ax, by - ay) || 1;
    const nx = (-(by - ay) / len) * 9 * size;
    const ny = ((bx - ax) / len) * 9 * size;
    shape('line', { x1: ax - nx, y1: ay - ny, x2: ax + nx, y2: ay + ny, class: 'm-line', 'stroke-width': 2.5 * size }, svg);
    const trail = Array.from({ length: TRAIL }, (_, i) => shape('line', { class: 'm-trail', 'stroke-width': (2 + (4.5 * (i + 1)) / TRAIL) * size, opacity: ((i + 1) / TRAIL) ** 1.6 }, svg));
    const others = shape('g', {}, svg);
    const me = shape('g', { class: 'm-me' }, svg);
    shape('circle', { r: 9 * size, class: 'm-pulse' }, me);
    shape('circle', { r: 7.5 * size, class: 'm-dot', 'stroke-width': 2.5 * size }, me);
    const tag = shape('text', { class: 'm-tag', 'font-size': 15 * size, 'stroke-width': 4 * size }, svg);
    view = { ...f, w, h, size, others, dots: [], me, tag, trail };
    drawCars(true);
  }

  function drawCars(latest) {
    if (!view || $('map-box').hidden) return;
    const cars = glide.at(latest && STILL.matches ? Infinity : Date.now() - MAP_DELAY_MS);
    let n = 0;
    let mine = null;
    for (const c of cars) {
      if (c.me) { mine = c; continue; }
      if (c.pit) continue;
      const at = isNum(c.f) ? view.on(c.f) : isNum(c.x) && isNum(c.z) ? view.at(c.x, c.z) : null;
      if (!at) continue;
      const dot = view.dots[n] || (view.dots[n] = shape('circle', { r: 3.6 * view.size, class: 'm-other' }, view.others));
      dot.setAttribute('cx', at[0].toFixed(1));
      dot.setAttribute('cy', at[1].toFixed(1));
      n++;
    }
    while (view.dots.length > n) view.dots.pop().remove();

    const at = !mine ? null : mine.pit && isNum(mine.x) && isNum(mine.z) ? view.at(mine.x, mine.z) : isNum(mine.f) ? view.on(mine.f) : isNum(mine.x) && isNum(mine.z) ? view.at(mine.x, mine.z) : null;
    view.me.style.display = at ? '' : 'none';
    view.tag.style.display = at ? '' : 'none';
    const tail = !!at && isNum(mine.f) && !mine.pit;
    view.trail.forEach((l, i) => {
      l.style.display = tail ? '' : 'none';
      if (!tail) return;
      const [x1, y1] = view.on(mine.f - (TRAIL - i) * 0.0045);
      const [x2, y2] = view.on(mine.f - (TRAIL - i - 1) * 0.0045);
      l.setAttribute('x1', x1.toFixed(1)); l.setAttribute('y1', y1.toFixed(1));
      l.setAttribute('x2', x2.toFixed(1)); l.setAttribute('y2', y2.toFixed(1));
    });
    if (!at) return;
    view.me.setAttribute('transform', `translate(${at[0].toFixed(1)} ${at[1].toFixed(1)})`);
    // The name goes outwards, where there is no track under it.
    const right = at[0] > view.w / 2;
    text(view.tag, data.driver || '');
    view.tag.setAttribute('text-anchor', right ? 'end' : 'start');
    view.tag.setAttribute('x', (at[0] + (right ? -14 : 14) * view.size).toFixed(1));
    view.tag.setAttribute('y', (at[1] + 5 * view.size).toFixed(1));
  }

  function frame() {
    if (!STILL.matches) drawCars(false);
    requestAnimationFrame(frame);
  }

  /* ---- start ---- */

  function start() {
    if (!DEMO && !token()) {
      document.body.dataset.view = 'ended';
      text($('big'), 'Part of this link is missing');
      text($('line'), 'Open the whole address you were sent, or ask for it again.');
      return;
    }
    new ResizeObserver(drawTrack).observe(svg);
    document.addEventListener('visibilitychange', () => { if (!document.hidden && !(data && data.over) && !(data && data.state === 'ended')) void tick(); });
    addEventListener('online', () => { if (fails) void tick(); });
    setInterval(paint, 1000);
    requestAnimationFrame(frame);
    void tick();
  }
  // A second link opened in the same tab changes only the fragment.
  addEventListener('hashchange', () => location.reload());

  if (DEMO) {
    const s = document.createElement('script');
    s.src = 'dev/follow-demo.js';
    s.onload = start;
    document.head.appendChild(s);
  } else start();
})(typeof window === 'undefined' ? globalThis : window);
