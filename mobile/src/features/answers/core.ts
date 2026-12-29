/** What a button on an alert means, with no phone in it so it can be tested: reading the push, the request it makes, and the words that follow. */
export type Act = 'pit_call' | 'message' | 'next';
export type Alert = { act: Act; id: string; to: string; from: string | null; until: number; tag: string };
export type Said = 'confirmed' | 'declined' | 'got_it' | 'reply' | 'ready' | 'cannot';
export type Entry = { alert: Alert; said: Said; text: string };

type Button = { identifier: Said; buttonTitle: string; reply?: true; destructive?: true };
/** Category names must not hold ":" or "-". The server sends these same three (companion-push/push.ts). */
export const CATEGORIES: Record<Act, { id: string; buttons: Button[] }> = {
  pit_call: { id: 'apex_pit_call', buttons: [{ identifier: 'confirmed', buttonTitle: 'Confirm' }, { identifier: 'declined', buttonTitle: "Can't do it", destructive: true }] },
  message: { id: 'apex_message', buttons: [{ identifier: 'got_it', buttonTitle: 'Got it' }, { identifier: 'reply', buttonTitle: 'Reply', reply: true }] },
  next: { id: 'apex_next', buttons: [{ identifier: 'ready', buttonTitle: "I'm ready" }, { identifier: 'cannot', buttonTitle: "Can't make it", destructive: true }] },
};

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const uuid = (v: unknown): v is string => typeof v === 'string' && UUID.test(v);

/** The data in a push, or null for one that is not ours to answer. */
export function readAlert(raw: unknown): Alert | null {
  if (!raw || typeof raw !== 'object') return null;
  const d = raw as Record<string, unknown>;
  const act = d.act as Act;
  const until = typeof d.until === 'string' ? Date.parse(d.until) : NaN;
  if (typeof d.act !== 'string' || !Object.hasOwn(CATEGORIES, d.act) || !uuid(d.id) || !uuid(d.to) || Number.isNaN(until)) return null;
  if (act === 'message' && !uuid(d.from)) return null;
  return { act, id: d.id, to: d.to, from: uuid(d.from) ? d.from : null, until, tag: typeof d.tag === 'string' ? d.tag : `${act}:${d.id}` };
}

/** The data of a push as a background task is handed it: the phone passes it on as text. */
export function taskData(payload: unknown): Record<string, unknown> | null {
  const text = (payload as { data?: { dataString?: unknown } } | null)?.data?.dataString;
  return typeof text === 'string' ? parse(text) : null;
}
/** The data of an alert somebody touched. Already read for a listener, still text for a background task. */
export function contentData(content: unknown): Record<string, unknown> | null {
  const c = content as { data?: Record<string, unknown> | null; dataString?: unknown } | null;
  return c?.data ?? (typeof c?.dataString === 'string' ? parse(c.dataString) : null);
}
function parse(text: string) {
  try { const v: unknown = JSON.parse(text); return v && typeof v === 'object' ? (v as Record<string, unknown>) : null; } catch { return null; }
}

/** The answer a touched button gives, or null for a plain tap, a stranger's button or an empty reply. */
export function readAnswer(alert: Alert, action: string, userText?: string | null): Entry | null {
  const button = CATEGORIES[alert.act].buttons.find((b) => b.identifier === action);
  if (!button) return null;
  const text = button.reply ? Array.from((userText ?? '').replace(/\s+/g, ' ').trim()).slice(0, 120).join('').trim() : '';
  return button.reply && !text ? null : { alert, said: button.identifier, text };
}

/** The same reply twice gets the same id, so the server keeps one. */
export function replyId(e: Entry) {
  const hash = (seed: number) => {
    let h = seed;
    for (const c of `${e.alert.id}|${e.text}`) h = Math.imul(h ^ c.codePointAt(0)!, 16777619) >>> 0;
    return h.toString(16).padStart(8, '0');
  };
  const h = [2166136261, 374761393, 668265263, 1274126177].map(hash).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20)}`;
}

/** The call to the server for an answer. */
export function requestFor(e: Entry): { fn: string; args: Record<string, unknown> } {
  const { alert, said, text } = e;
  if (said === 'reply') return { fn: 'companion_send', args: { p_kind: 'message', p_payload: { text }, p_to: alert.from, p_client_id: replyId(e) } };
  if (said === 'ready' || said === 'cannot') return { fn: 'companion_next_answer', args: { p_stint: alert.id, p_answer: said } };
  return { fn: 'pc_command_ack', args: { p_id: alert.id, p_status: said === 'declined' ? 'declined' : 'confirmed', p_result: '' } };
}

export type Note = { title: string; body: string };
/** What to say when the server would not take an answer. */
export function refusal(reason: string, e: Entry): Note {
  const { act } = e.alert;
  switch (reason) {
    case 'expired': return act === 'pit_call' ? { title: 'Too late, that call has expired', body: 'Your answer was not passed on.' }
      : act === 'message' ? { title: 'Too late, that message has expired', body: 'The sender will not see that you got it.' }
      : { title: 'Too late to answer', body: 'That stint has already started, or the race is over.' };
    case 'superseded': return { title: 'Too late, that call was replaced', body: 'There is a newer pit call. Answer that one.' };
    case 'already_answered': return { title: 'That was already answered', body: 'The first answer, from your PC or another phone, stands.' };
    case 'not_next': return { title: 'You are not in next any more', body: 'The plan has changed, so your answer was not sent.' };
    case 'not_found': return { title: 'Your answer was not sent', body: act === 'next' ? 'That stint is no longer in your plan.' : 'That call is no longer there.' };
    case 'not_teammate': return { title: 'Your reply was not sent', body: 'You are not in a team together any more.' };
    case 'signed_out': return { title: 'Your answer was not sent', body: 'Sign in to Apex to answer calls from your team.' };
    case 'wrong_person': return { title: 'Your answer was not sent', body: 'That alert was for another Apex account.' };
    case 'rate_limited': return { title: 'Your answer was not sent', body: 'That is a lot of answers. Wait a moment and try again in Apex.' };
    case 'not_entitled': return { title: 'Your reply was not sent', body: 'Your Apex membership is not active.' };
    case 'not_deployed': return { title: 'Your answer was not sent', body: 'Answering from an alert is not switched on yet.' };
    default: return { title: 'Your answer was not sent', body: 'Something went wrong. Open Apex and try again.' };
  }
}
export const WAITING: Note = { title: 'Your answer has not sent yet', body: 'Open Apex when you have signal and it will go, if there is still time.' };
export const LOST: Note = { title: 'Your answer did not send', body: 'There was no signal in time.' };

/** Whether an alert still on the phone has had its day. `status` is the command's, when we know it. */
export function isOver(a: Alert, me: string, now: number, status?: string) {
  return a.to !== me || a.until <= now || (status !== undefined && !['pending', 'delivered', 'done'].includes(status));
}
