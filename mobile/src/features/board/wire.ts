/** One private line to one PC, as docs/BOARD-LINK.md lays it down. Used to pair, and by the board itself. */
import * as Device from 'expo-device';
import { uuid } from '@/lib/companion';
import { supabase } from '@/lib/supabase';
import type { Saved } from './boardKeys';
import { fromPc, HI_EVERY_MS, LINK_LIVES_MS, linkState, NO_FACTS, offsetOf, seal, tick, type Clock, type FromPc, type LinkState } from './link';

/** Runs evenly even when the phone's own clock is put right in the middle of a race. */
const base = Date.now() - performance.now();
export const steady = () => base + performance.now();

export type Wire = {
  link: () => LinkState;
  joined: () => boolean;
  /** False when there is no link this instant: nothing is kept to be sent later. */
  press: (p: { id: string; action: string; dir: 1 | -1 }) => boolean;
  close: () => void;
};
// Supabase hands back the old line while it is still being closed, so a new one waits its turn.
let closing: Promise<unknown> = Promise.resolve();

export function openWire({ userId, pcId, saved: { key, phoneId }, onChange, onMessage }: { userId: string; pcId: string; saved: Saved; onChange: () => void; onMessage: (m: FromPc) => void }): Wire {
  let ch: ReturnType<typeof supabase.channel> | null = null, closed = false, facts = NO_FACTS(steady()), clock: Clock = [], stateAt = -Infinity;
  let beat: ReturnType<typeof setInterval> | undefined, again: ReturnType<typeof setTimeout> | undefined;
  const asked = new Map<string, number>();

  const send = (message: object) => {
    // Without this check supabase-js would post it over plain web requests instead, which is exactly the late second way in we do not want.
    if (!ch || !facts.joined || ch.state !== 'joined' || !supabase.realtime.isConnected()) return false;
    void ch.send({ type: 'broadcast', event: 'm', payload: seal(key, 'pc', phoneId, message) });
    return true;
  };
  const hi = () => {
    const n = uuid();
    if (!send({ t: 'hi', n, name: (Device.modelName ?? 'Phone').slice(0, 40) })) return;
    asked.set(n, steady());
    if (asked.size > 6) asked.delete(asked.keys().next().value!);
  };
  const joined = (on: boolean) => {
    clearInterval(beat);
    if (on || facts.joined) facts = { ...facts, joined: on, everJoined: facts.everJoined || on, changedAt: steady() };
    if (on) { hi(); beat = setInterval(hi, HI_EVERY_MS); }
    onChange();
  };
  const take = (payload: unknown) => {
    const m = closed ? null : fromPc(payload, key, phoneId);
    if (!m) return;
    const now = steady();
    if (m.t === 'here') {
      const sent = asked.get(m.n);
      if (sent === undefined) return; // not an answer to anything we asked
      asked.delete(m.n);
      clock = tick(clock, sent, now, m.now);
      facts = { ...facts, heardAt: now, gone: null, who: false };
    } else if (m.t === 'state') {
      const offset = offsetOf(clock);
      // An old one, played again or overtaken on the way, must not light a button.
      if (offset === null || Math.abs(m.now - now - offset) > LINK_LIVES_MS || (m.now < stateAt && stateAt - m.now < LINK_LIVES_MS)) return;
      stateAt = m.now;
      facts = { ...facts, heardAt: now };
    } else if (m.t === 'gone') facts = { ...facts, gone: m.off ? 'off' : 'removed' };
    // Anyone on this account could have sent it, so signed word from the PC counts for more.
    else if (m.t === 'who') { if (linkState(facts, now) === 'up') return; facts = { ...facts, who: true }; }
    onMessage(m);
    onChange();
  };
  const open = async () => {
    await closing;
    await supabase.realtime.setAuth().catch(() => {});
    if (closed) return;
    const line = supabase.channel(`board:${userId}:${pcId}`, { config: { private: true, broadcast: { self: false, ack: false } } });
    ch = line;
    line.on('broadcast', { event: 'm' }, (e) => take(e.payload)).subscribe((status) => {
      if (closed || ch !== line) return;
      joined(status === 'SUBSCRIBED');
      // It rejoins by itself after an error, but not once the server has shut the line.
      if (status === 'CLOSED') { ch = null; again = setTimeout(() => void open(), 2000); }
    });
  };
  void open();

  return {
    link: () => linkState(facts, steady()),
    joined: () => facts.joined,
    press: (p) => {
      const offset = offsetOf(clock), now = steady();
      return offset !== null && linkState(facts, now) === 'up' && send({ t: 'press', ...p, at: Math.round(now + offset) });
    },
    close: () => {
      if (closed) return;
      send({ t: 'bye' });
      closed = true;
      clearInterval(beat); clearTimeout(again);
      if (ch) closing = supabase.removeChannel(ch).catch(() => {});
    },
  };
}
