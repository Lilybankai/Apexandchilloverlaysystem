/** Guest links: made, listed and switched off through migration 0060's functions. */
import { useQuery, useQueryClient } from '@tanstack/react-query';
import * as Clipboard from 'expo-clipboard';
import { Platform, Share } from 'react-native';
import { useAuth } from '@/lib/auth';
import { rpc, source } from '@/lib/data';
import { readPref, writePref } from '@/lib/store';
import { DEMO_URL, keepTokens, linkUrl, reasonText, type GuestLink, type Hours, type Made } from './logic';

type Links = { links: GuestLink[]; urls: Record<string, string> };

let demoLinks: GuestLink[] = [];
function demoMake(hours: Hours): string {
  const now = Date.now(), id = `demo-${now}`;
  demoLinks = [{ id, race_only: hours === null, created_at: new Date(now).toISOString(), expires_at: new Date(now + (hours ?? 24) * 3_600_000).toISOString(), finished: false, opened_at: null }, ...demoLinks];
  return DEMO_URL;
}

export function useGuestLinks(open: boolean) {
  const { userId } = useAuth();
  const qc = useQueryClient();
  const key = ['guest', 'links', userId];
  // The server keeps only a hash, so the phone that made a link is the one that can send it again.
  const store = `guest.tokens.${userId}`;
  const q = useQuery({
    queryKey: key, enabled: !!userId, retry: false, staleTime: 60_000, refetchInterval: open ? 10_000 : false,
    queryFn: () => source<Links>({
      demo: () => ({ links: demoLinks, urls: Object.fromEntries(demoLinks.map((l) => [l.id, DEMO_URL])) }),
      live: async () => {
        const { links = [] } = await rpc<{ links?: GuestLink[] }>('guest_links_mine');
        const tokens = await readPref<Record<string, string>>(store, {});
        return { links, urls: Object.fromEntries(Object.entries(keepTokens(tokens, links)).map(([id, t]) => [id, linkUrl(t)])) };
      },
    }),
  });
  const refresh = () => qc.invalidateQueries({ queryKey: key });

  /** Makes a link and returns its address. */
  async function make(hours: Hours): Promise<string> {
    const url = await source<string>({
      demo: () => demoMake(hours),
      live: async () => {
        const r = await rpc<Made>('guest_link_create', { p_hours: hours });
        if (!r.ok) throw new Error(reasonText(r.reason));
        const kept = keepTokens(await readPref<Record<string, string>>(store, {}), q.data?.links ?? []);
        await writePref(store, { ...kept, [r.id]: r.token });
        return linkUrl(r.token);
      },
    });
    void refresh();
    return url;
  }
  async function switchOff(id: string) {
    await source<void>({
      demo: () => { demoLinks = demoLinks.filter((l) => l.id !== id); },
      live: async () => {
        const r = await rpc<{ ok: boolean; reason?: string }>('guest_link_revoke', { p_id: id });
        if (!r.ok && r.reason !== 'not_found') throw new Error(reasonText(r.reason));
      },
    });
    await refresh();
  }
  return { ...q, make, switchOff };
}

export const copyLink = (url: string) => Clipboard.setStringAsync(url);
/** The phone's share sheet. A browser has none worth having, so there it copies. Says which it did. */
export async function sendLink(url: string): Promise<'shared' | 'copied' | 'closed'> {
  if (Platform.OS === 'web') { await copyLink(url); return 'copied'; }
  const text = 'Watch my car live';
  const r = await Share.share(Platform.OS === 'ios' ? { message: text, url } : { message: `${text}: ${url}` });
  return r.action === Share.dismissedAction ? 'closed' : 'shared';
}
