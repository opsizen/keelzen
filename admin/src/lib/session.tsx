// Session: who the token is, which commands exist (and which this token may run), the current site and its settings.
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { ItemType } from '../screens/shared';
import { api, hasScope, isSignedOut, openPreview, type CommandInfo, type Me } from './api';
import { namedTypes } from './own';
import { hasUnsaved } from './router';
import { useT } from '../i18n';

export interface SiteSettings {
  name: string;
  locales: string[];
  defaultLocale: string;
  currency?: string;
  timezone: string;
  primaryDomain?: string;
  [k: string]: unknown;
}
export interface SiteInfo { slug: string; settings: SiteSettings; version?: string; domains: string[]; published: number | null; cssBytes?: number }

export interface Session {
  me: Me;
  commands: Map<string, CommandInfo>;
  /** True when the command exists on this server and the token's scopes allow it. */
  can(name: string): boolean;
  /** True when the command exists on this server (whatever the scopes). */
  has(name: string): boolean;
  logout(): void;
}
export const SessionCtx = createContext<Session | null>(null);
export function useSession(): Session {
  const s = useContext(SessionCtx);
  if (!s) throw new Error('No session');
  return s;
}
export function makeSession(me: Me, list: CommandInfo[], logout: () => void): Session {
  const commands = new Map(list.map((c) => [c.name, c]));
  return {
    me, commands, logout,
    has: (name) => commands.has(name),
    can: (name) => { const c = commands.get(name); return !!c && hasScope(me.scopes, c.scope); },
  };
}

export interface SiteName { slug: string; name: string; domains: string[]; primaryDomain?: string }
/** The websites to choose from; undefined where there is no choice: one website, and nobody who could add another. */
export function useSites(): SiteName[] | undefined {
  const s = useSession();
  const [sites, setSites] = useState<SiteName[]>([]);
  const every = !s.me.site && s.can('site.list');
  useEffect(() => { if (every) api.call<{ sites: SiteName[] }>('site.list').then((r) => setSites(r.sites), () => {}); }, [every, s]);
  return every && (sites.length > 1 || s.can('site.create')) ? sites : undefined;
}

export interface SiteState {
  slug: string;
  info: SiteInfo | undefined;
  /** Item types of the site, with their names in the language of the admin (namedTypes); undefined while they load. */
  types?: ItemType[];
  error: unknown;
  reload(): void;
  /** After something was taken back beside the open screen: reads the site again, and the screen starts anew with it (`epoch` counts that). A screen with
   *  unsaved text stays: a list reads its entries again around the typed cells, the others show after Discard what is stored now, and ask when
   *  somebody saves over it. */
  renew(): Promise<void>;
  epoch: number;
  /** Content language picked in the header (one of the site's locales). */
  locale: string;
  setLocale(l: string): void;
  call<T = any>(name: string, input?: Record<string, unknown>): Promise<T>;
}
const writes = new Set<() => void>();
/** Hear of every command of this page that changed something. */
export const onWrite = (fn: () => void) => { writes.add(fn); return () => { writes.delete(fn); }; };

export const SiteCtx = createContext<SiteState | null>(null);
export function useSite(): SiteState {
  const s = useContext(SiteCtx);
  if (!s) throw new Error('No site');
  return s;
}

export function SiteProvider({ slug, children }: { slug: string; children: ReactNode }) {
  const [info, setInfo] = useState<SiteInfo>();
  const [stored, setTypes] = useState<ItemType[]>();
  const t = useT();
  const types = useMemo(() => stored && namedTypes(t, stored), [stored, t]);
  const [error, setError] = useState<unknown>();
  const infoRef = useRef(info); // what is shown stays while somebody signs in again
  infoRef.current = info;
  const [n, setN] = useState(0);
  const [epoch, setEpoch] = useState(0);
  const [locale, setLocaleState] = useState<string>('');
  const take = useCallback((x: SiteInfo) => {
    setInfo(x);
    setLocaleState((cur) => (cur && x.settings.locales.includes(cur) ? cur : x.settings.defaultLocale));
  }, []);
  const { commands } = useSession();
  const call = useCallback(<T,>(name: string, input: Record<string, unknown> = {}) => {
    const answer = api.call<T>(name, input, slug);
    if (commands.get(name)?.write) answer.then(() => writes.forEach((fn) => fn()), () => {});
    return answer;
  }, [slug, commands]);
  useEffect(() => {
    let live = true;
    setError(undefined);
    // Pictures that are not published yet load only with the preview cookie, so no screen starts without it.
    Promise.all([call<SiteInfo>('site.get'), openPreview(slug)]).then(([x]) => {
      if (live) take(x);
    }, (e) => { if (live && !(infoRef.current && isSignedOut(e))) setError(e); });
    call<{ types: ItemType[] }>('types.list').then((x) => live && setTypes(x.types), () => live && setTypes((cur) => cur ?? []));
    return () => { live = false; };
  }, [call, slug, n, take]);
  const renew = useCallback(async () => {
    const [site, kinds] = await Promise.all([call<SiteInfo>('site.get').catch(() => undefined), call<{ types: ItemType[] }>('types.list').catch(() => undefined)]);
    if (site) take(site);
    if (kinds) setTypes(kinds.types);
    if (!hasUnsaved()) setEpoch((x) => x + 1);
  }, [call, take]);
  // openPreview renews the cookie only when half of its lifetime has passed.
  useEffect(() => {
    const timer = setInterval(() => void openPreview(slug), 10 * 60_000);
    return () => clearInterval(timer);
  }, [slug]);
  const value = useMemo<SiteState>(() => ({ slug, info, types, error, reload: () => setN((x) => x + 1), renew, epoch, locale: locale || info?.settings.defaultLocale || 'en', setLocale: setLocaleState, call }), [slug, info, types, error, renew, epoch, locale, call]);
  return <SiteCtx.Provider value={value}>{children}</SiteCtx.Provider>;
}
