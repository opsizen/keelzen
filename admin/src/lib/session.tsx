// Session: who the token is, which commands exist (and which this token may run), the current site and its settings.
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { same, type ItemType } from '../screens/shared';
import { api, hasScope, openPreview, type CommandInfo, type Me } from './api';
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
/** `products`: how many it sells. `everyName`: the website opens also at names that are not among its `domains`, because the server has no other one or takes it for them. */
export interface SiteInfo { slug: string; settings: SiteSettings; version?: string; domains: string[]; everyName?: boolean; published: number | null; cssBytes?: number; products?: number }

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
/**
 * The websites to choose from, and how to read them again; undefined where there is no choice: one website, and nobody who could add another.
 * The one that is open is called there as on the rest of the screen, which is read again with them.
 */
export function useSites(): { sites: SiteName[]; look: () => void } | undefined {
  const s = useSession();
  const site = useContext(SiteCtx), open = site?.info;
  const [read, setRead] = useState<SiteName[]>([]);
  const every = !s.me.site && s.can('site.list');
  const list = useCallback(() => { if (every) api.call<{ sites: SiteName[] }>('site.list').then((r) => setRead(r.sites), () => {}); }, [every, s]);
  useEffect(list, [list]);
  const sites = useMemo(() => read.map((x) => (x.slug === open?.slug ? { slug: x.slug, name: open.settings.name, domains: open.domains, primaryDomain: open.settings.primaryDomain } : x)), [read, open]);
  return every && (read.length > 1 || s.can('site.create')) ? { sites, look: () => { list(); site?.reload(); } } : undefined;
}

export interface SiteState {
  slug: string;
  info: SiteInfo | undefined;
  /** Item types of the site, with their names in the language of the admin (namedTypes); undefined while they load. */
  types?: ItemType[];
  /** Why the site cannot be shown; one that is shown stays, with what somebody types in it, also when the server does not answer once. */
  error: unknown;
  /** Reads the site again. That also happens by itself (useFresh). */
  reload(): void;
  /** After something was taken back beside the open screen: reads the site again, and the screen starts anew with it (`epoch` counts that). A screen with
   *  unsaved text stays: a list reads its entries again around the typed cells, the others show after Discard what is stored now, and ask when
   *  somebody saves over it. `wrote`: a command of this page has just changed something, so the site is being read already. */
  renew(wrote?: boolean): Promise<void>;
  epoch: number;
  /** Content language picked in the header (one of the site's locales). */
  locale: string;
  setLocale(l: string): void;
  call<T = any>(name: string, input?: Record<string, unknown>, signal?: AbortSignal): Promise<T>;
}
const writes = new Set<() => void>();
/** Hear of every command of this page that changed something. */
export const onWrite = (fn: () => void) => { writes.add(fn); return () => { writes.delete(fn); }; };
/** Reads again after every command of this page that changed something (`wrote`), when the window gets the focus, and every minute while it is in sight: others change things too. */
export function useFresh(read: (wrote: boolean) => unknown): void {
  useEffect(() => {
    const again = () => void read(false);
    const off = onWrite(() => void read(true)), timer = setInterval(() => { if (!document.hidden) again(); }, 60_000);
    window.addEventListener('focus', again);
    return () => { off(); clearInterval(timer); window.removeEventListener('focus', again); };
  }, [read]);
}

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
  const [epoch, setEpoch] = useState(0);
  const [locale, setLocaleState] = useState<string>('');
  const { commands } = useSession();
  const call = useCallback(<T,>(name: string, input: Record<string, unknown> = {}, signal?: AbortSignal) => {
    const answer = api.call<T>(name, input, slug, signal);
    // A batch writes when one of its commands does; one that only asks changes nothing.
    if ((name === 'batch' ? (input.ops as { cmd: string }[]).map((x) => x.cmd) : [name]).some((x) => commands.get(x)?.write)) answer.then(() => writes.forEach((fn) => fn()), () => {});
    return answer;
  }, [slug, commands]);
  /** The number of the last reading that began, and that of the one which is shown. */
  const turn = useRef({ last: 0, shown: 0 });
  /** The last reading that began by itself, as after each command that changed something. */
  const going = useRef<Promise<void>>(undefined);
  /** What is the same as before stays the same for the screens, unless they need all of it `anew`. */
  const read = useCallback(async (anew = false) => {
    const mine = ++turn.current.last;
    // Pictures that are not published yet load only with the preview cookie, so no screen starts without it.
    const [site, kinds] = await Promise.all([call<SiteInfo>('site.get'), call<{ types: ItemType[] }>('types.list').then((x) => x.types, () => undefined), openPreview(slug)]);
    if (mine < turn.current.shown) return; // a later one was faster
    turn.current.shown = mine;
    setInfo((was) => (!anew && same(was, site) ? was : site));
    setTypes((was) => (!kinds || (!anew && same(was, kinds)) ? was ?? [] : kinds));
    // Somebody writes in this language: the text goes nowhere else when the language is switched off meanwhile.
    setLocaleState((cur) => (cur && (site.settings.locales.includes(cur) || hasUnsaved()) ? cur : site.settings.defaultLocale));
  }, [call, slug]);
  // Gives nothing back: screens run it as an effect, and React would take a promise for the way to end that.
  const reload = useCallback(() => {
    setError(undefined);
    going.current = read().catch((e) => { if (!turn.current.shown) setError(e); });
  }, [read]);
  useEffect(reload, [reload]);
  useFresh(reload);
  const renew = useCallback(async (wrote = false) => {
    if (wrote && going.current) {
      await going.current;
      setInfo((x) => x && { ...x });
      setTypes((x) => x && [...x]);
    } else await read(true).catch(() => {});
    if (!hasUnsaved()) setEpoch((x) => x + 1);
  }, [read]);
  // openPreview renews the cookie only when half of its lifetime has passed.
  useEffect(() => {
    const timer = setInterval(() => void openPreview(slug), 10 * 60_000);
    return () => clearInterval(timer);
  }, [slug]);
  const value = useMemo<SiteState>(() => ({ slug, info, types, error, reload, renew, epoch, locale: locale || info?.settings.defaultLocale || 'en', setLocale: setLocaleState, call }), [slug, info, types, error, reload, renew, epoch, locale, call]);
  return <SiteCtx.Provider value={value}>{children}</SiteCtx.Provider>;
}
