'use strict';
/**
 * Whether this account registered a hardware dash (the code card in the box).
 *
 * The cloud decides: my_hardware_dash() and redeem_dash_code() (migration
 * 0053). The answer is kept on disk for the account that got it, so the dash
 * still works on a rig that is offline; a clear "no" replaces it.
 */
const fs = require('node:fs');
const path = require('node:path');

const CACHE_FILE = 'hardware-dash.json';
const REFRESH_MS = 6 * 60 * 60 * 1000;

function createHardwareDash() {
  let auth = null;
  let file = '';
  let onChange = () => {};
  let owned = false;
  let userId = '';
  let timer = null;

  const currentUser = () => {
    const st = auth && auth.stateForUi();
    return st && st.signedIn && st.user ? String(st.user.id || '') : '';
  };
  function readCache() {
    try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; }
  }
  function set(next) {
    if (next === owned) return;
    owned = next;
    onChange();
  }
  function remember(uid, next) {
    try {
      if (next) fs.writeFileSync(file, JSON.stringify({ userId: uid, owned: true }), 'utf8');
      else fs.rmSync(file, { force: true });
    } catch { /* the cloud is asked again next time */ }
    set(next);
  }

  /** Signed in, out or as someone else: the last account's dash goes at once. */
  function onAuthChanged() {
    userId = currentUser();
    const cache = userId ? readCache() : null;
    set(!!cache && cache.owned === true && cache.userId === userId);
    return refresh();
  }

  async function refresh() {
    const uid = currentUser();
    if (!uid) return;
    const res = await auth.rpc('my_hardware_dash', {});
    // Offline, or a cloud without 0053 yet: keep what we knew.
    if (!res || !res.ok || !res.body || uid !== currentUser()) return;
    remember(uid, res.body.owned === true);
  }

  return {
    init(o) {
      auth = o.auth;
      file = path.join(o.userDataDir, CACHE_FILE);
      onChange = o.onChange || onChange;
      if (timer) clearInterval(timer);
      timer = setInterval(() => void refresh(), REFRESH_MS);
      if (timer.unref) timer.unref();
      return onAuthChanged();
    },
    onAuthChanged,
    refresh,
    owned: () => owned && !!userId && userId === currentUser(),
    async redeem(code) {
      const text = typeof code === 'string' ? code.trim().slice(0, 40) : '';
      if (!text) return { ok: false, error: 'Type the code first.' };
      const uid = currentUser();
      if (!uid) return { ok: false, signedOut: true, error: 'Sign in first.' };
      const res = await auth.rpc('redeem_dash_code', { p_code: text });
      if (!res || !res.ok) {
        return { ok: false, signedOut: !!(res && res.signedOut), error: res && res.signedOut ? 'Sign in first.' : 'Could not check that code. Try again in a moment.' };
      }
      const body = res.body || {};
      if (!body.ok) return { ok: false, error: body.error || 'That code was not accepted.' };
      if (uid === currentUser()) { userId = uid; remember(uid, true); }
      return { ok: true };
    },
  };
}

module.exports = { createHardwareDash };
