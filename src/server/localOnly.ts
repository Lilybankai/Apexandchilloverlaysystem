/**
 * Who may talk to the local server.
 *
 * It listens on this PC only, but "this PC" includes every web page open in the
 * driver's browser. A page cannot read our replies, yet it can still send a POST
 * that changes the pit menu, or open a WebSocket, which browsers do not guard at
 * all. So:
 *
 *   Host    must be an IP address, `localhost`, or the configured bind host. A
 *           site whose DNS name is pointed at 127.0.0.1 arrives with its own name.
 *   Origin  browsers attach it to every cross-site POST and every WebSocket. When
 *           present it must be ours. Programs (the app itself, Stream Deck) send none.
 *
 * Deliberately free of server imports so scripts/test-local-only.js can run it alone.
 */
import type { IncomingMessage } from 'node:http';
import { isIP } from 'node:net';

type Head = Pick<IncomingMessage, 'headers' | 'method'>;

const bare = (hostname: string): string => hostname.toLowerCase().replace(/^\[|\]$/g, '');

function parse(url: string): URL | null {
  try {
    return new URL(url);
  } catch {
    return null;
  }
}

function hostOk(req: Head, bindHost: string): boolean {
  const raw = req.headers.host;
  if (!raw) return true; // HTTP/1.0 tools; no browser omits it
  const u = parse(`http://${raw}`);
  if (!u) return false;
  const name = bare(u.hostname);
  return name === 'localhost' || isIP(name) !== 0 || name === bare(bindHost);
}

function sameOrigin(req: Head, origin: string): boolean {
  const from = parse(origin);
  const to = parse(`http://${req.headers.host ?? ''}`);
  return !!from && !!to && from.protocol === 'http:' && from.host === to.host;
}

/** Pages and data may be fetched by any local page; anything that is not a read must come from our own. */
export function httpAllowed(req: Head, bindHost: string): boolean {
  if (!hostOk(req, bindHost)) return false;
  if (req.method === 'GET' || req.method === 'HEAD') return true;
  const origin = req.headers.origin;
  return !origin || sameOrigin(req, origin);
}

/**
 * The feeds are read-only, so pages on this PC may use them too: a scene saved as a
 * file (`file://`) or somebody's own overlay on another local port. `null` is refused,
 * because a sandboxed frame on any website sends it.
 */
export function upgradeAllowed(req: Head, bindHost: string): boolean {
  if (!hostOk(req, bindHost)) return false;
  const origin = req.headers.origin;
  if (!origin || origin === 'file://' || sameOrigin(req, origin)) return true;
  const from = parse(origin);
  if (!from || from.protocol !== 'http:') return false;
  const name = bare(from.hostname);
  return name === 'localhost' || name === '::1' || (isIP(name) === 4 && name.startsWith('127.'));
}
