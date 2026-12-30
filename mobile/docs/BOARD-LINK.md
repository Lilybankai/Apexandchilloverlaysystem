# Button board: the link between phone and PC

Both halves are built to this page. The reasons and the safety rules are in `BUTTON-BOARD.md`.

## The channel
Supabase Realtime, broadcast only, **private**. Topic: `board:<user_id>:<pc_id>`. Migration 0064 lets an account join only topics that start with its own id. `pc_id` is the id `my_pcs` returns. No fallback of any kind: no channel, no presses.

One event, `m`. The payload is an envelope:
```
{ v: 1, to: 'pc' | <phoneId>, from: 'pc' | <phoneId>, body: '<JSON text>', mac: '<64 hex>' }
mac = HMAC-SHA256(key, `1|${to}|${from}|${body}`)      over UTF-8, body exactly as sent
```
Check `mac` before parsing `body`. Drop anything over 8 KB, with the wrong `v`, or not addressed to you, without a word. `phoneId` is a uuid the phone makes once per account and PC pairing.

## Pairing
The PC shows a code: 12 characters of `0123456789ABCDEFGHJKMNPQRSTVWXYZ`, drawn as `ABCD-EFGH-JKMN`, good for 10 minutes and one phone. The driver types it on the phone. **The code never goes over the network.** Both sides make the key from it:
```
code = upper case, anything not a letter or digit removed, O → 0, I and L → 1
key  = SHA-256(`apex-board-v1|${userId}|${pcId}|${code}`)      userId and pcId in lower case
```
The phone sends `hi` signed with the new key. The PC tries its saved phones, then the code on show; a match saves the phone and uses the code up. The phone keeps the key in SecureStore once `here` comes back correctly signed. At most 5 phones per PC.

## Phone to PC
| body | |
|---|---|
| `{t:'hi', n, name}` | On joining, then every 5 s while the board is open. `n` is fresh each time. `name` is the phone's model, 40 characters at most |
| `{t:'press', id, action, dir, at}` | `id` a uuid, `dir` 1 or -1, `at` in the **PC's** clock |
| `{t:'bye'}` | Leaving the board |

## PC to phone
| body | |
|---|---|
| `{t:'here', n, now}` | Answer to `hi`. The phone takes the PC's clock from it: `offset = now - (sent + received) / 2`, keeping the reading with the shortest round trip of the last six. No press is sent before the first `here` |
| `{t:'ans', id, ok, why?}` | One per press that was judged. `why` is a sentence for the driver, 80 characters at most |
| `{t:'state', now, sim, onTrack, r, race}` | When something changed, at most once a second, and at least every 5 s, to phones heard from in the last 15 s |
| `{t:'gone'}` | This phone was removed, or the board was switched off on the PC (`off: true`) |

- `sim`: `'lmu' | 'iracing' | 'r3e'`, or null when none is chosen.
- `r`: `{ [actionId]: { value?: string, on?: boolean } }`, only what the game or the app reads back. A missing id has nothing to show.
- `race`: null off track, else `{ lap, fuelLaps, gapAhead, pit: {inLaps} | null, damage: {repairSec, words} | null, flag: {kind: 'yellow' | 'blue', words, detail} | null }`. Any figure may be null.

One message is not signed, because there is no key to sign it with: `{ v: 1, to: <phoneId>, from: 'pc', who: true }`, sent (once per phone per 10 s) when a `hi` matches no saved phone. The phone may say "This PC does not know this phone. Pair it again." It must not delete anything because of it.

## Rules for a press
1. More than 1.5 s old by the PC's clock (or that far ahead of it): `ans` with "Too late, not done".
2. An `id` seen before: ignored, not answered.
3. An action not on the board's list, or not for the game that is open: refused with the reason.
4. More than 12 presses in a second from one phone: refused, "Too many presses".
5. Otherwise it goes through `runAction`, like a key or a wheel button. `ok` is false with the reason when that fails.
6. The phone waits 2.5 s, then says "No answer, check the game". With no `state` or `here` for 8 s, the link is down: presses fail at once with "No link to your PC".

## New actions for this
`pit.fuelFull` (LMU: energy and fuel rows to full), `overlay.show`, `overlay.hide`.
