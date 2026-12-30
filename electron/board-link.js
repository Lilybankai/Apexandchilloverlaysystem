/**
 * electron/board-link.js — the PC's half of the phone's button board.
 * -----------------------------------------------------------------------------
 * mobile/docs/BOARD-LINK.md is the contract. A phone the driver has allowed sends
 * signed presses over a private Supabase Realtime channel; each goes through the
 * same runAction a key or a wheel button does, and the phone is told what became
 * of it and what the game now reads.
 *
 * ## Rules this file keeps
 *   • Off until the driver turns it on, and only for phones paired with a code
 *     shown on this PC. The code itself never leaves the two screens.
 *   • Never late, never twice, never queued for later.
 *   • Only what is on the board's list (board-state.js).
 *   • No phone paired and no code on show: no connection at all.
 *   • It never throws, and does nothing synchronous on disk.
 *
 * No Electron in here: scripts/test-board-link.js drives it with a fake socket.
 */

'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const CODE_LETTERS = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const CODE_LENGTH = 12;
const CODE_MS = 10 * 60 * 1000;
const PHONES_MAX = 5;
const PRESS_LIVES_MS = 1500;
const PRESSES_PER_SEC = 12;
/** A phone not heard from for this long is not sent anything. */
const PHONE_LIVES_MS = 15 * 1000;
const STATE_EVERY_MS = 5000;
const MESSAGE_MAX = 8 * 1024;
const HEARTBEAT_MS = 25 * 1000;
const RETRY_MIN_MS = 2000;
const RETRY_MAX_MS = 60 * 1000;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isUuid = (v) => typeof v === 'string' && UUID_RE.test(v);

/* -------------------------------------------------------------------------- */
/*  Codes, keys and envelopes                                                 */
/* -------------------------------------------------------------------------- */

function makeCode() {
  // 256 is a multiple of 32, so no letter is likelier than another.
  return [...crypto.randomBytes(CODE_LENGTH)].map((b) => CODE_LETTERS[b % 32]).join('');
}
const showCode = (code) => code.replace(/(.{4})(?=.)/g, '$1-');
const cleanCode = (raw) =>
  String(raw).toUpperCase().replace(/[^A-Z0-9]/g, '').replace(/O/g, '0').replace(/[IL]/g, '1');

function makeKey(userId, pcId, code) {
  return crypto
    .createHash('sha256')
    .update(`apex-board-v1|${String(userId).toLowerCase()}|${String(pcId).toLowerCase()}|${cleanCode(code)}`, 'utf8')
    .digest();
}
const macOf = (key, to, from, body) =>
  crypto.createHmac('sha256', key).update(`1|${to}|${from}|${body}`, 'utf8').digest('hex');

function seal(key, to, from, message) {
  const body = JSON.stringify(message);
  return { v: 1, to, from, body, mac: macOf(key, to, from, body) };
}
function macMatches(key, env) {
  const want = Buffer.from(macOf(key, env.to, env.from, env.body), 'hex');
  const got = Buffer.from(env.mac, 'hex');
  return got.length === want.length && crypto.timingSafeEqual(got, want);
}
/** An envelope for this PC with everything in place, or null. Says nothing about who signed it. */
function readEnvelope(p) {
  if (!p || typeof p !== 'object' || p.v !== 1 || p.to !== 'pc' || !isUuid(p.from)) return null;
  if (typeof p.body !== 'string' || p.body.length > MESSAGE_MAX) return null;
  if (typeof p.mac !== 'string' || !/^[0-9a-f]{64}$/.test(p.mac)) return null;
  return p;
}
function parseBody(body) {
  try {
    const m = JSON.parse(body);
    return m && typeof m === 'object' && !Array.isArray(m) ? m : null;
  } catch {
    return null;
  }
}
const cleanLine = (raw, max) =>
  [...String(raw == null ? '' : raw).slice(0, max * 8).replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\p{Cs}]+/gu, ' ').replace(/\s+/g, ' ').trim()]
    .slice(0, max).join('').trim();

/** The saved phones as a small JSON file in the app's own folder. */
function phoneStore(file) {
  return {
    async load() {
      try {
        const raw = JSON.parse(await fs.promises.readFile(file, 'utf8'));
        return Array.isArray(raw && raw.phones) ? raw.phones : [];
      } catch {
        return [];
      }
    },
    async save(phones) {
      await fs.promises.mkdir(path.dirname(file), { recursive: true });
      const tmp = `${file}.tmp`;
      await fs.promises.writeFile(tmp, JSON.stringify({ phones }), 'utf8');
      await fs.promises.rename(tmp, file);
    },
  };
}

/* -------------------------------------------------------------------------- */
/*  The service                                                               */
/* -------------------------------------------------------------------------- */

/**
 * @param {object} deps
 * @param {{ accessToken: () => Promise<string|null>, stateForUi: () => object }} deps.auth
 * @param {string} deps.pcId
 * @param {string} deps.url      the project, https://…
 * @param {string} deps.apiKey   its publishable key
 * @param {Function} deps.WebSocket
 * @param {{ load, save }} deps.store   phoneStore() or a stand-in
 * @param {boolean} deps.enabled        the switch, off by default
 * @param {() => object} deps.state     { sim, onTrack, r, race }
 * @param {(id: string) => string} deps.refuse  why this action cannot be pressed now, or ''
 * @param {(id: string, dir: number) => Promise<object>} deps.run   main's runAction
 * @param {(error: string) => string} deps.say  a failure in the driver's words
 * @param {(state: object) => void} deps.onChange
 * @param {() => number} [deps.now]
 */
function createBoardLink(deps) {
  const { auth, store } = deps;
  const pcId = String(deps.pcId).toLowerCase();
  const now = deps.now || Date.now;

  let enabled = deps.enabled === true;
  let closed = false;
  /** All accounts' phones; only the signed-in one's are ever used. */
  let phones = [];
  let ready = false;
  let code = null; // { text, key, until, uid }
  let socket = null;
  let joined = false;
  let topic = '';
  let ref = 0;
  let lastToken = '';
  let beatAt = 0;
  let answered = true;
  let retryAt = 0;
  let fails = 0;
  let connecting = false;
  let timer = null;
  let saving = Promise.resolve();
  /** phone id → { seenAt, sentAt, last, presses: [], told } */
  const live = new Map();
  const seen = new Map(); // press id → when
  /** LMU's pit menu is read, changed and written back whole, so two at once would lose one. */
  let pitWork = Promise.resolve();

  const userId = () => {
    try {
      const s = auth.stateForUi();
      return s && s.signedIn && s.user && s.user.id ? String(s.user.id).toLowerCase() : null;
    } catch {
      return null;
    }
  };
  const mine = () => { const uid = userId(); return uid ? phones.filter((p) => p.uid === uid) : []; };
  const codeNow = () => (code && code.until > now() && code.uid === userId() ? code : null);

  function stateForUi() {
    const c = codeNow();
    return {
      enabled,
      connected: joined,
      code: c ? { text: showCode(c.text), until: c.until } : null,
      phones: mine().map(({ id, name, at }) => ({ id, name, at, here: isLive(id) })),
      full: mine().length >= PHONES_MAX,
    };
  }
  let lastUi = '';
  function changed() {
    const s = stateForUi();
    const text = JSON.stringify(s);
    if (text === lastUi) return;
    lastUi = text;
    try { deps.onChange(s); } catch { /* a window going down */ }
  }
  const isLive = (id) => { const l = live.get(id); return !!l && now() - l.seenAt < PHONE_LIVES_MS; };
  function save() {
    const rows = phones.map((p) => ({ ...p }));
    saving = saving.then(() => store.save(rows)).catch(() => {});
    return saving;
  }

  /* ---- the socket ---- */

  function frame(event, payload, to = topic) {
    if (!socket || socket.readyState !== 1) return false;
    try {
      socket.send(JSON.stringify({ topic: to, event, payload, ref: String(++ref), join_ref: '1' }));
      return true;
    } catch {
      return false;
    }
  }
  const emit = (payload) => joined && frame('broadcast', { type: 'broadcast', event: 'm', payload });
  const tell = (phone, message) => emit(seal(Buffer.from(phone.key, 'hex'), phone.id, 'pc', message));

  function drop() {
    const s = socket;
    socket = null;
    joined = false;
    lastToken = '';
    if (!s) return;
    s.onopen = s.onmessage = s.onclose = null;
    s.onerror = () => {};
    try { s.close(); } catch { /* already gone */ }
  }
  function lost() {
    drop();
    fails++;
    retryAt = now() + Math.min(RETRY_MAX_MS, RETRY_MIN_MS * 2 ** Math.min(fails - 1, 5));
    changed();
  }
  const wanted = () => enabled && !closed && ready && !!userId() && (mine().length > 0 || !!codeNow());

  async function connect() {
    if (connecting || socket || now() < retryAt) return;
    connecting = true;
    const uid = userId();
    try {
      const token = await auth.accessToken();
      if (!token || !wanted() || uid !== userId()) return;
      const ws = new deps.WebSocket(
        `${deps.url.replace(/^http/, 'ws')}/realtime/v1/websocket?apikey=${encodeURIComponent(deps.apiKey)}&vsn=1.0.0`,
        { maxPayload: 64 * 1024, handshakeTimeout: 10000 },
      );
      socket = ws;
      topic = `realtime:board:${uid}:${pcId}`;
      lastToken = token;
      beatAt = now();
      answered = true;
      ws.onopen = () => {
        frame('phx_join', {
          config: { broadcast: { ack: false, self: false }, presence: { key: '' }, postgres_changes: [], private: true },
          access_token: token,
        });
      };
      ws.onmessage = (e) => { if (socket === ws) receive(e.data); };
      ws.onclose = () => { if (socket === ws) lost(); };
      ws.onerror = () => { if (socket === ws) lost(); };
    } catch {
      lost();
    } finally {
      connecting = false;
    }
  }

  function receive(raw) {
    const text = String(raw);
    if (text.length > MESSAGE_MAX * 2) return;
    const m = parseBody(text);
    if (!m) return;
    if (m.topic === 'phoenix') { answered = true; return; }
    if (m.topic !== topic) return;
    if (m.event === 'phx_reply' && !joined) {
      if (m.payload && m.payload.status === 'ok') { joined = true; fails = 0; changed(); } else lost();
      return;
    }
    if (m.event === 'phx_close' || m.event === 'phx_error') { lost(); return; }
    if (m.event === 'system' && m.payload && m.payload.status === 'error') { lost(); return; }
    if (m.event === 'broadcast' && m.payload && m.payload.event === 'm') take(m.payload.payload);
  }

  /* ---- messages ---- */

  function take(payload) {
    const env = readEnvelope(payload);
    if (!env || !enabled) return;
    let phone = mine().find((p) => p.id === env.from);
    if (phone && !macMatches(Buffer.from(phone.key, 'hex'), env)) phone = null;
    if (!phone) phone = pair(env);
    if (!phone) { stranger(env.from); return; }
    const msg = parseBody(env.body);
    if (!msg) return;
    if (msg.t === 'hi') hello(phone, msg);
    else if (msg.t === 'press') void press(phone, msg);
    else if (msg.t === 'bye') { live.delete(phone.id); changed(); }
  }

  /** The first thing signed with the code on show makes a phone known, and uses the code up. */
  function pair(env) {
    const c = codeNow();
    if (!c || !macMatches(c.key, env)) return null;
    const msg = parseBody(env.body);
    if (!msg || msg.t !== 'hi') return null;
    phones = phones.filter((p) => !(p.id === env.from && p.uid === c.uid));
    if (mine().length >= PHONES_MAX) return null;
    const phone = { id: env.from, uid: c.uid, name: cleanLine(msg.name, 40) || 'Phone', key: c.key.toString('hex'), at: now() };
    phones.push(phone);
    code = null;
    live.delete(phone.id);
    void save();
    return phone;
  }

  /** Told so its screen can say "pair again". It proves nothing, and the phone treats it so. */
  const told = new Map();
  function stranger(id) {
    if (now() - (told.get(id) ?? -Infinity) < 10000) return;
    if (told.size > 50) told.clear();
    told.set(id, now());
    emit({ v: 1, to: id, from: 'pc', who: true });
  }

  function hello(phone, msg) {
    if (typeof msg.n !== 'string' || msg.n.length > 64) return;
    const l = live.get(phone.id) || { sentAt: -Infinity, last: '', presses: [] };
    if (!isLive(phone.id)) l.last = '';
    l.seenAt = now();
    live.set(phone.id, l);
    const name = cleanLine(msg.name, 40);
    if (name && name !== phone.name) { phone.name = name; void save(); }
    tell(phone, { t: 'here', n: msg.n, now: now() });
    changed();
    push();
  }

  const stale = (at) => !(Math.abs(now() - at) <= PRESS_LIVES_MS);
  async function press(phone, m) {
    if (!isUuid(m.id) || typeof m.action !== 'string' || m.action.length > 60 || (m.dir !== 1 && m.dir !== -1) || typeof m.at !== 'number') return;
    if (seen.has(m.id)) return;
    const at = now();
    seen.set(m.id, at);
    const answer = (why) => tell(phone, why ? { t: 'ans', id: m.id, ok: false, why: cleanLine(why, 80) } : { t: 'ans', id: m.id, ok: true });
    if (stale(m.at)) { answer('Too late, not done'); return; }
    const l = live.get(phone.id) || { seenAt: at, sentAt: -Infinity, last: '', presses: [] };
    live.set(phone.id, l);
    l.presses = l.presses.filter((t) => at - t < 1000);
    if (l.presses.length >= PRESSES_PER_SEC) { answer('Too many presses'); return; }
    l.presses.push(at);
    const job = async () => {
      // It may have waited behind another pit change, or been switched off meanwhile.
      if (!enabled || !phones.includes(phone)) return;
      if (stale(m.at)) { answer('Too late, not done'); return; }
      let why = '';
      try {
        why = deps.refuse(m.action);
        if (!why) {
          const r = await deps.run(m.action, m.dir);
          if (r && r.ok === false) why = deps.say(r.error || r.reason || '') || 'That did not work';
        }
      } catch {
        why = 'That did not work';
      }
      answer(why);
    };
    if (m.action.startsWith('pit.')) await (pitWork = pitWork.then(job, job));
    else await job();
  }

  /** What the buttons should show, to every phone with the board open. */
  function push() {
    const open = mine().filter((p) => isLive(p.id));
    if (!joined || !open.length) return;
    let body;
    try { body = deps.state(); } catch { return; }
    const text = JSON.stringify(body);
    for (const p of open) {
      const l = live.get(p.id);
      const age = now() - l.sentAt;
      if (age < 900 || (text === l.last && age < STATE_EVERY_MS)) continue;
      if (tell(p, { t: 'state', now: now(), ...body })) { l.sentAt = now(); l.last = text; }
    }
  }

  /* ---- the beat ---- */

  function tick() {
    if (closed || !ready) return;
    for (const [id, at] of seen) if (now() - at > PRESS_LIVES_MS * 4) seen.delete(id);
    if (code && !codeNow()) code = null;
    if (!wanted()) {
      if (socket) drop();
      changed();
      return;
    }
    if (socket && topic !== `realtime:board:${userId()}:${pcId}`) drop(); // another account signed in
    if (!socket) { void connect(); changed(); return; }
    if (now() - beatAt >= HEARTBEAT_MS) {
      if (!answered || !joined) { lost(); return; }
      beatAt = now();
      answered = false;
      frame('heartbeat', {}, 'phoenix');
      // Realtime closes a channel when its token runs out, so a new one goes up as soon as there is one.
      Promise.resolve(auth.accessToken()).then((t) => {
        if (t && joined && t !== lastToken) { lastToken = t; frame('access_token', { access_token: t }); }
      }).catch(() => {});
    }
    push();
    changed();
  }

  function goodbye(list, off) {
    for (const p of list) if (isLive(p.id)) tell(p, off ? { t: 'gone', off: true } : { t: 'gone' });
  }

  return {
    stateForUi,
    async start() {
      const rows = await store.load().catch(() => []);
      phones = (Array.isArray(rows) ? rows : []).filter((p) => p && isUuid(p.id) && isUuid(p.uid) && /^[0-9a-f]{64}$/.test(p.key || ''))
        .map((p) => ({ id: p.id, uid: p.uid.toLowerCase(), key: p.key, name: cleanLine(p.name, 40) || 'Phone', at: Number(p.at) || 0 }));
      ready = true;
      if (closed) return;
      timer = setInterval(tick, 1000);
      if (timer.unref) timer.unref();
      tick();
    },
    tick,
    setEnabled(on) {
      if (enabled === (on === true)) return;
      if (enabled) goodbye(mine(), true);
      enabled = on === true;
      if (!enabled) { code = null; live.clear(); }
      retryAt = 0;
      fails = 0;
      tick();
      changed();
    },
    /** Show a code for one new phone. */
    allow() {
      const uid = userId();
      if (!enabled || !uid) return { ok: false, error: uid ? 'Turn the button board on first.' : 'Sign in first.' };
      if (mine().length >= PHONES_MAX) return { ok: false, error: `That is ${PHONES_MAX} phones already. Remove one first.` };
      const text = makeCode();
      code = { text, key: makeKey(uid, pcId, text), until: now() + CODE_MS, uid };
      retryAt = 0;
      tick();
      changed();
      return { ok: true, state: stateForUi() };
    },
    cancelCode() { code = null; tick(); changed(); return { ok: true }; },
    forget(id) {
      const p = mine().find((x) => x.id === id);
      if (!p) return { ok: false };
      goodbye([p], false);
      phones = phones.filter((x) => x !== p);
      live.delete(p.id);
      void save();
      tick();
      changed();
      return { ok: true };
    },
    shutdown() {
      if (closed) return;
      // Nothing is said: the phone still belongs here, and sees the link go quiet.
      closed = true;
      if (timer) clearInterval(timer);
      drop();
    },
  };
}

module.exports = { createBoardLink, phoneStore, makeCode, showCode, cleanCode, makeKey, seal, macMatches, readEnvelope };
