/** What a tapped alert may open. Anything else in a push is ignored. */
const PATHS = new Set(['/', '/team', '/team/stints', '/team/hours', '/review', '/results', '/stats', '/fuel', '/setups', '/compete', '/compete/rivals', '/compete/schedule', '/pc', '/alerts']);
export function alertPath(url: unknown): string | null {
  if (typeof url !== 'string' || url.length > 300) return null;
  const m = /^(\/[a-z/]*)(\?[\w=&%.~:+-]*)?$/i.exec(url);
  return m && PATHS.has(m[1]!) ? url : null;
}
