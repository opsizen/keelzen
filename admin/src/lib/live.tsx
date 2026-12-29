// The state of the site, the same for every screen: what is not live yet and who changed it, when the live version was published, what stops a
// publish, how many requests are new, and how many orders somebody has to look at. It is read again after every write of this page, when the window gets the focus, when somebody
// opens what shows it, and every minute.
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { Issue } from './issues';
import { changesOf, DEEDS, isAbout, type Change, type Deed, type Pending, type Revision } from './log';
import { useFresh, useSession, useSite } from './session';
import { directory, type Who } from './who';

export interface Snapshot { id: number; createdAt: string; actor: string; who?: Who; message: string; published: boolean }
export interface Live {
  pending?: Pending; changes: Change[]; revisions: Revision[]; snapshots: Snapshot[]; live?: Snapshot; newRequests: number;
  /** Orders that somebody has to look at; 0 on a website that sells nothing. */
  ordersToLook: number;
  /** What was done at once and is no part of the draft, like a price. */
  deeds: Deed[];
  /** What the check of the website found. It takes seconds on a large one: while it is `checking`, they are those of a draft before this one; `unchecked`: why the check did not come. */
  errors: Issue[]; warnings: Issue[]; checking: boolean; unchecked?: unknown;
  /** Why the server did not say what waits, while nothing is known yet. */
  failed?: unknown;
  /** Reads all of it again; done when the new state is there, and of the check only that it is `checking`. `whole`: when that has come too. */
  reload(whole?: boolean): Promise<void>;
  /** After a command of this page that changed something: done when the state that it left is there. Each of them reads that by itself, and it is not read twice for this. */
  written(): Promise<void>;
  /** For a screen that somebody opens to see what happened: reads again, unless that was done just now. */
  look(): void;
  /** The panel with the changes is open; `first`: the key of the change that stands on top, like "entry:ent_1". */
  panel: false | { first?: string }; openPanel(open: boolean, first?: string): void;
  /** Home shows what is not live in a strip of its own; while that is in sight, the bar at the bottom of a phone does not repeat it. */
  strip: boolean; setStrip(seen: boolean): void;
  /** The address of the page or article that is open, on the live website; "/" for every other screen. "View site" opens it. */
  viewed: string; setViewed(path: string): void;
}
const Ctx = createContext<Live | null>(null);
export const useLive = (): Live => {
  const v = useContext(Ctx);
  if (!v) throw new Error('No site');
  return v;
};
export const useLiveMaybe = () => useContext(Ctx);

/** For the screen of one page or article: "View site" opens it, when visitors can open it too. `key`: like "page:about". */
export function useViewed(key: string, path: string | null | undefined, shown: boolean): void {
  const live = useLiveMaybe();
  const change = live?.changes.find((c) => isAbout(c, key));
  // A new page is not there yet, and one with a new address still has the old one there.
  const to = path && shown && live?.live && change?.act !== 'added' && !change?.details.some((d) => d.key === 'log.address') ? path : '/';
  const set = live?.setViewed;
  useEffect(() => { set?.(to); return () => set?.('/'); }, [set, to]);
}

type Loaded = Pick<Live, 'pending' | 'revisions' | 'snapshots' | 'newRequests' | 'ordersToLook' | 'deeds'>;
const NONE: Loaded = { revisions: [], snapshots: [], newRequests: 0, ordersToLook: 0, deeds: [] };
/** `of`: the review of the list that the check is about. */
interface Checked extends Pick<Live, 'errors' | 'warnings'> { of?: string; why?: unknown }

/** The answer, or nothing when this person may not ask or the server did not answer. */
type Opt = <T>(cmd: string, input: Record<string, unknown>) => Promise<T | undefined>;
interface Page { revisions: Revision[]; next?: number | null }
/** Every change since the last publish, however many, and the latest ones before it. */
async function revisions(opt: Opt): Promise<Revision[] | undefined> {
  const read = (more: Record<string, unknown>) => opt<Page>('revisions.list', { limit: 200, withBodies: true, ...more });
  const page = await read({});
  if (!page) return undefined;
  const all = page.revisions;
  for (let next = page.next; next && all.length < 2000; ) {
    const more: Page | undefined = await read({ since: 'live', before: next });
    if (!more?.revisions.length) break;
    all.push(...more.revisions);
    next = more.next;
  }
  return all;
}

export function LiveProvider({ children }: { children: ReactNode }) {
  const s = useSession();
  const site = useSite();
  const [data, setData] = useState(NONE), [failed, setFailed] = useState<unknown>(), [check, setCheck] = useState<Checked>({ errors: [], warnings: [] });
  const [panel, setPanel] = useState<Live['panel']>(false);
  const [strip, setStrip] = useState(false);
  const [viewed, setViewed] = useState('/');
  const turn = useRef(0), read = useRef(0), asked = useRef<AbortController>(undefined);
  /** The last reading, and the one that a command of this page began by changing something. */
  const newest = useRef<Promise<void>>(undefined), byWrite = useRef<Promise<void>>(undefined);
  const { call } = site, sells = !!site.info?.products;
  const readAll = useCallback(async (whole: boolean): Promise<void> => {
    const mine = ++turn.current;
    read.current = Date.now();
    // Nobody waits for the check of an older draft any more. A browser has few connections to a server: some that wait for it, and the next undo waits too.
    asked.current?.abort();
    let why: unknown;
    const opt: Opt = async (cmd, input) => (s.can(cmd) ? call<any>(cmd, input).catch((e) => { why ??= e; }) : undefined);
    const [pending, revs, hist, leads, journal, orders] = await Promise.all([
      opt<Pending>('publish.pending', {}),
      revisions(opt),
      opt<{ snapshots: Snapshot[] }>('history.list', { limit: 20 }),
      opt<{ total?: number }>('leads.list', { status: 'new', limit: 1 }),
      opt<{ entries: { at: string; actor: string; via: string; command: string; ok: boolean }[] }>('journal.list', { limit: 200 }),
      sells ? opt<{ total?: number }>('orders.list', { look: true, limit: 1 }) : { total: 0 },
    ]);
    // A later one shows the new state.
    if (mine !== turn.current) return newest.current;
    const who = directory(journal?.entries ?? [], revs ?? []);
    // What did not come this time stays as it was, so that a short break of the connection never says "all is live".
    setData((was) => ({
      pending: pending ?? was.pending, newRequests: leads?.total ?? was.newRequests, ordersToLook: orders?.total ?? was.ordersToLook,
      deeds: journal?.entries.filter((x) => x.ok && x.via !== 'cli' && Object.hasOwn(DEEDS, x.command)).map((x) => ({ who: who(x.actor), at: x.at, k: DEEDS[x.command]! })) ?? was.deeds,
      revisions: revs?.map((r) => ({ ...r, who: who(r.actor, r.by) })) ?? was.revisions, snapshots: hist?.snapshots.map((x) => ({ ...x, who: who(x.actor) })) ?? was.snapshots,
    }));
    setFailed(why);
    // The check is asked for when the list is there: it is never of an older draft then, and the list does not wait for it on a server with one processor.
    const { signal } = asked.current = new AbortController();
    const found = ({ errors, warnings, why }: Partial<Checked>) => { if (mine === turn.current) setCheck((was) => ({ of: pending?.review ?? was.of, errors: errors ?? was.errors, warnings: warnings ?? was.warnings, why })); };
    setCheck((was) => (was.why ? { ...was, of: undefined, why: undefined } : was));
    const came = s.can('validate') ? call<Partial<Checked>>('validate', {}, signal).then(found, (why) => found({ why })) : found({});
    if (whole) await came;
  }, [call, s, sells]);
  const reload = useCallback((whole = false) => (newest.current = readAll(whole)), [readAll]);
  const look = useCallback(() => { if (Date.now() - read.current > 1000) void reload(); }, [reload]);
  const openPanel = useCallback((open: boolean, first?: string) => { setPanel(open && { first }); if (open) look(); }, [look]);
  // Whoever goes away waits for nothing any more: the last reading counts as overtaken, though none comes after it, and its check is given up.
  useEffect(() => { look(); return () => { read.current = 0; turn.current++; newest.current = undefined; asked.current?.abort(); }; }, [look]);
  useFresh(useCallback((wrote) => { const done = reload(); if (wrote) byWrite.current = done; }, [reload]));
  const written = useCallback(() => { const done = byWrite.current ?? reload(); byWrite.current = undefined; return done; }, [reload]);
  const live = data.snapshots.find((x) => x.published);
  const changes = useMemo(() => (data.pending ? changesOf(data.pending, data.revisions, live?.createdAt, site.types) : []), [data, live?.createdAt, site.types]);
  const value = useMemo<Live>(() => ({
    ...data, errors: check.errors, warnings: check.warnings, checking: !!data.pending && check.of !== data.pending.review, unchecked: check.why,
    failed: data.pending ? undefined : failed, live, changes, reload, written, look, panel, openPanel, strip, setStrip, viewed, setViewed,
  }), [data, check, failed, live, changes, reload, written, look, panel, openPanel, strip, viewed]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
