/**
 * Alert choices on their way to the account. A choice is written to the phone first and stays there until the
 * server has it, so leaving the screen, closing the app or losing signal cannot undo it.
 * Pure: storage and the server are passed in.
 */
export interface Box<T> { read: () => Promise<T | null>; write: (v: T | null) => Promise<void>; send: (v: T) => Promise<void>; refused: (e: unknown) => boolean }

export function outbox<T>(box: Box<T>) {
  let held: T | null | undefined; // undefined: not read from the phone yet
  let sending: Promise<void> | null = null;
  let disk: Promise<void> = Promise.resolve();
  const store = (v: T | null) => { held = v; disk = disk.then(() => box.write(v)); return disk; };
  const waiting = async () => {
    if (held === undefined) { const v = await box.read(); if (held === undefined) held = v; }
    return held ?? null;
  };
  async function drain() {
    for (let v = await waiting(); v; v = await waiting()) {
      try { await box.send(v); }
      catch (e) {
        // Trying again cannot help with a refusal. A newer choice still gets its turn.
        if (box.refused(e)) { if (held === v) { await store(null); throw e; } continue; }
        throw e;
      }
      if (held === v) await store(null);
    }
  }
  return {
    waiting,
    put: store,
    /** Send what is waiting, newest only, one at a time. Fails if it could not be sent; the choice is then kept. */
    flush: () => (sending ??= drain().finally(() => { sending = null; })),
  };
}
