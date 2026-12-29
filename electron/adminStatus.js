'use strict';
/**
 * Whether the signed-in account is an Apex admin, kept in main.
 *
 * The panel asks admin_whoami itself for the Admin tab; main never needed to
 * know until the Dash overlay (catalog `gated: 'dash'`): offered to admins and
 * to accounts with a registered hardware dash (Carl, 2026-12-29: "admin users
 * only ... or people we give access to"). Asked on sign-in and every few
 * hours; a failed or offline answer keeps the last one for the same account,
 * and a different account starts from "no".
 */
const REFRESH_MS = 6 * 60 * 60 * 1000;

function createAdminStatus() {
  let auth = null;
  let onChange = () => {};
  let admin = false;
  let userId = '';
  let timer = null;

  const currentUser = () => {
    const st = auth && auth.stateForUi();
    return st && st.signedIn && st.user ? String(st.user.id || '') : '';
  };
  function set(next) {
    if (next === admin) return;
    admin = next;
    onChange();
  }

  async function refresh() {
    const uid = currentUser();
    if (!uid) { set(false); return; }
    let res = null;
    try { res = await auth.rpc('admin_whoami', {}); } catch { res = null; }
    if (!res || !res.ok || uid !== currentUser()) return;
    set(res.body === true);
  }

  /** Signed in, out or as someone else: the last account's answer goes at once. */
  function onAuthChanged() {
    const uid = currentUser();
    if (uid !== userId) { userId = uid; set(false); }
    return refresh();
  }

  return {
    init(o) {
      auth = o.auth;
      onChange = o.onChange || onChange;
      if (timer) clearInterval(timer);
      timer = setInterval(() => void refresh(), REFRESH_MS);
      if (timer.unref) timer.unref();
      return onAuthChanged();
    },
    onAuthChanged,
    refresh,
    isAdmin: () => admin && !!userId && userId === currentUser(),
  };
}

module.exports = { createAdminStatus };
