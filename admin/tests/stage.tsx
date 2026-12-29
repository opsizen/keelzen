// A site for the tests of one screen: it answers the commands with `answers`, remembers what was sent, and knows the state of the site like the shell.
import { act, fireEvent, render, screen } from '@testing-library/react';
import { vi } from 'vitest';
import { ApiError, type OpResult } from '../src/lib/api';
import { LiveProvider } from '../src/lib/live';
import type { Revision } from '../src/lib/log';
import { replaceRoute } from '../src/lib/router';
import { makeSession, SessionCtx, SiteCtx, type SiteState } from '../src/lib/session';
import { unknown, type UsedBy } from '../src/lib/usage';
import type { ItemType } from '../src/screens/shared';
import { ConfirmProvider, ToastProvider } from '../src/ui/kit';

type Answers = Record<string, unknown>;
interface Stage { settings?: Record<string, unknown>; domains?: string[]; everyName?: boolean; products?: number; types?: ItemType[]; answers?: Answers; scopes?: any[]; without?: string[]; route?: string; locale?: string }

const NONE: Answers = {
  'publish.pending': { live: 1, added: [], changed: [], removed: [], review: '1-a' }, 'revisions.list': { revisions: [], next: null }, 'history.list': { snapshots: [] },
  validate: { errors: [], warnings: [] }, 'journal.list': { entries: [] }, 'leads.list': { total: 0 }, 'pages.list': { pages: [] }, 'entries.list': { entries: [] },
  'redirects.list': { redirects: [] }, 'media.list': { media: [] }, 'auth.apps.list': { apps: [] }, 'auth.tokens.list': { tokens: [] },
};
const SCOPES: Record<string, string> = { 'pages.update': 'content', 'site.update': 'content', 'revisions.revert': 'content', batch: 'read', 'preview.render': 'read', 'redirects.set': 'design', 'redirects.delete': 'design', publish: 'publish', rollback: 'publish', 'history.restore': 'publish', 'auth.apps.revoke': 'read', 'auth.tokens.create': 'admin', 'auth.tokens.revoke': 'admin', 'auth.tokens.list': 'admin', 'site.domains.add': 'admin', 'site.domains.remove': 'admin', 'site.delete': 'admin' };

/** The server's batch: the answers of its commands, each by `call`. */
export async function batch(call: (name: string, input: any) => Promise<any>, { ops }: { ops: { cmd: string; input: any }[] }): Promise<{ results: OpResult[] }> {
  const results: OpResult[] = [];
  for (const { cmd, input } of ops) results.push(await call(cmd, input).then((data) => ({ cmd, ok: true as const, data }), (e: ApiError) => ({ cmd, ok: false as const, error: { code: e.code, message: e.message } })));
  return { results };
}
/** The server refuses a batch that goes by a list older than the last change of one of its records. */
export function refuseStale(revs: Revision[], { ifUnchanged: seen }: any): void {
  const newer = revs.filter((r) => r.id > seen.revision && seen.records.includes(`${r.entity}:${r.entityId}`));
  if (newer.length) throw new ApiError({ code: 'changed_since', message: 'no', data: { newer } });
}

/** The server refuses a batch that takes away what something else uses by now, unless the batch names that. */
export function refuseUsed(uses: UsedBy[], { ifUnchanged: seen }: any): void {
  if (unknown(uses, seen.uses).length) throw new ApiError({ code: 'used_elsewhere', message: 'no', data: { uses } });
}

/** An answer that is a function gets the input. An answer that a command changes: write to `answers`, which is this very object. Another language that the screen chooses is there after `show()`. */
export function stage(ui: React.ReactNode, { settings = {}, domains = [], everyName = true, products = 0, types = [], answers = {}, scopes = ['admin'], without = [], route = '', locale = 'en' }: Stage = {}) {
  const calls: [string, any][] = [];
  const now = { settings: { name: 'Demo', locales: ['en'], defaultLocale: 'en', timezone: 'UTC', ...settings } as any, version: 'v1', domains, everyName, products, locale };
  const all: Answers = { ...NONE, ...answers };
  const call = async (name: string, input: any = {}): Promise<any> => {
    calls.push([name, input]);
    if (name === 'site.get' && !all[name]) return { slug: 'demo', ...now };
    if (name === 'batch' && !all[name]) return batch(call, input);
    const x = all[name], answer = structuredClone(typeof x === 'function' ? await x(input, now) : x ?? {});
    if (name in SCOPES && SCOPES[name] !== 'read') queueMicrotask(show); // the site is read again after every write
    return answer;
  };
  const names = [...new Set([...Object.keys(NONE), ...Object.keys(SCOPES), ...Object.keys(answers)])].filter((n) => !without.includes(n));
  const session = makeSession({ id: 'per_sam', name: 'Sam', scopes, site: 'demo' }, names.map((name) => ({ name, title: '', scope: (SCOPES[name] ?? 'read') as any, write: name in SCOPES })), () => {});
  replaceRoute(`#/s/demo/${route}`);
  let view: ReturnType<typeof render> | undefined; // some screens read the settings again as soon as they open
  const show = () => { if (view) act(() => view!.rerender(tree())); };
  const tree = () => {
    const site: SiteState = { slug: 'demo', info: { slug: 'demo', settings: structuredClone(now.settings), version: now.version, domains: [...now.domains], everyName: now.everyName, products: now.products, published: 1 }, types, error: undefined, reload: () => show(), renew: async () => show(), epoch: 0, locale: now.locale, setLocale: (l) => { now.locale = l; }, call };
    return <ToastProvider><ConfirmProvider><SessionCtx.Provider value={session}><SiteCtx.Provider value={site}><LiveProvider>{ui}</LiveProvider></SiteCtx.Provider></SessionCtx.Provider></ConfirmProvider></ToastProvider>;
  };
  view = render(tree());
  return { now, show, answers: all, calls, sent: (name: string) => calls.filter(([x]) => x === name).map(([, input]) => input) };
}
/** The window and every element have this width until `to` gives another one: happy-dom lays nothing out. `undo` at the end. */
export function widths(px: number) {
  const seen = new Set<() => void>(), was = window.innerWidth;
  window.innerWidth = px;
  vi.stubGlobal('ResizeObserver', class { constructor(private fn: () => void) {} observe() { seen.add(this.fn); } disconnect() { seen.delete(this.fn); } });
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get: () => px });
  return { to: (x: number) => act(() => { px = window.innerWidth = x; seen.forEach((fn) => fn()); }), undo: () => { window.innerWidth = was; vi.unstubAllGlobals(); delete (HTMLElement.prototype as any).clientWidth; } };
}
export const press = async (name: string | RegExp) => fireEvent.click((await screen.findAllByRole('button', { name })).at(-1)!);
export const write = (el: HTMLElement, value: string) => fireEvent.change(el, { target: { value } });
