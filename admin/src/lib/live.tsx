// The state of the site, the same for every screen: what is not live yet and who changed it, when the live version was published, what stops a
// publish, and how many requests are new. It is read again after every write of this page, when the window gets the focus, when somebody
// opens what shows it, and every minute.
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { changesOf, type Change, type Pending, type Revision } from './log';
import { onWrite, useSession, useSite } from './session';
import { directory, type Who } from './who';

export interface Snapshot { id: number; createdAt: string; actor: string; who?: Who; message: string; published: boolean }
export interface Issue { code: string; message: string; fix: string; where: string }
export interface Live {
  pending?: Pending; changes: Change[]; revisions: Revision[]; snapshots: Snapshot[]; live?: Snapshot;
  errors: Issue[]; warnings: Issue[]; newRequests: number;
  /** Why the server did not say what waits, while nothing is known yet. */
  failed?: unknown;
  /** Reads all of it again; done when the new state is there. */
  reload(): Promise<void>;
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
  const change = live?.changes.find((c) => c.key === key);
  // A new page is not there yet, and one with a new address still has the old one there.
  const to = path && shown && live?.live && change?.act !== 'added' && !change?.details.some((d) => d.label === 'log.address') ? path : '/';
  const set = live?.setViewed;
  useEffect(() => { set?.(to); return () => set?.('/'); }, [set, to]);
}

type Loaded = Pick<Live, 'pending' | 'revisions' | 'snapshots' | 'errors' | 'warnings' | 'newRequests'>;
const NONE: Loaded = { revisions: [], snapshots: [], errors: [], warnings: [], newRequests: 0 };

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
  const [data, setData] = useState(NONE), [failed, setFailed] = useState<unknown>();
  const [panel, setPanel] = useState<Live['panel']>(false);
  const [strip, setStrip] = useState(false);
  const [viewed, setViewed] = useState('/');
  const turn = useRef(0), read = useRef(0);
  const { call } = site;
  const reload = useCallback(async () => {
    const mine = ++turn.current;
    read.current = Date.now();
    let why: unknown;
    const opt: Opt = async (cmd, input) => (s.can(cmd) ? call<any>(cmd, input).catch((e) => { why ??= e; }) : undefined);
    const [pending, revs, hist, report, leads, journal] = await Promise.all([
      opt<Pending>('publish.pending', {}),
      revisions(opt),
      opt<{ snapshots: Snapshot[] }>('history.list', { limit: 20 }),
      opt<{ errors: Issue[]; warnings: Issue[] }>('validate', {}),
      opt<{ total?: number }>('leads.list', { status: 'new', limit: 1 }),
      opt<{ entries: { actor: string; via: string }[] }>('journal.list', { limit: 200 }),
    ]);
    if (mine !== turn.current) return;
    const who = directory(journal?.entries ?? [], revs ?? []);
    // What did not come this time stays as it was, so that a short break of the connection never says "all is live".
    setData((was) => ({
      pending: pending ?? was.pending, errors: report?.errors ?? was.errors, warnings: report?.warnings ?? was.warnings, newRequests: leads?.total ?? was.newRequests,
      revisions: revs?.map((r) => ({ ...r, who: who(r.actor, r.by) })) ?? was.revisions, snapshots: hist?.snapshots.map((x) => ({ ...x, who: who(x.actor) })) ?? was.snapshots,
    }));
    setFailed(why);
  }, [call, s]);
  const look = useCallback(() => { if (Date.now() - read.current > 1000) void reload(); }, [reload]);
  const openPanel = useCallback((open: boolean, first?: string) => { setPanel(open && { first }); if (open) look(); }, [look]);
  useEffect(() => {
    look();
    const off = onWrite(() => void reload());
    const timer = setInterval(() => { if (!document.hidden) void reload(); }, 60_000);
    const focus = () => void reload();
    window.addEventListener('focus', focus);
    return () => { off(); clearInterval(timer); window.removeEventListener('focus', focus); read.current = 0; };
  }, [reload, look]);
  const live = data.snapshots.find((x) => x.published);
  const changes = useMemo(() => (data.pending ? changesOf(data.pending, data.revisions, live?.createdAt, site.types) : []), [data, live?.createdAt, site.types]);
  const value = useMemo<Live>(() => ({ ...data, failed: data.pending ? undefined : failed, live, changes, reload, look, panel, openPanel, strip, setStrip, viewed, setViewed }), [data, failed, live, changes, reload, look, panel, openPanel, strip, viewed]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
