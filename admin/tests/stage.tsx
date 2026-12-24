// A site for the tests of one screen: it answers the commands with `answers`, remembers what was sent, and knows the state of the site like the shell.
import { act, fireEvent, render, screen } from '@testing-library/react';
import { LiveProvider } from '../src/lib/live';
import { replaceRoute } from '../src/lib/router';
import { makeSession, SessionCtx, SiteCtx, type SiteState } from '../src/lib/session';
import type { ItemType } from '../src/screens/shared';
import { ConfirmProvider, ToastProvider } from '../src/ui/kit';

type Answers = Record<string, unknown>;
interface Stage { settings?: Record<string, unknown>; domains?: string[]; types?: ItemType[]; answers?: Answers; scopes?: any[]; without?: string[]; route?: string; locale?: string }

const NONE: Answers = {
  'publish.pending': { live: 1, added: [], changed: [], removed: [], review: '1-a' }, 'revisions.list': { revisions: [], next: null }, 'history.list': { snapshots: [] },
  validate: { errors: [], warnings: [] }, 'journal.list': { entries: [] }, 'leads.list': { total: 0 }, 'pages.list': { pages: [] }, 'entries.list': { entries: [] },
  'redirects.list': { redirects: [] }, 'media.list': { media: [] }, 'auth.apps.list': { apps: [] }, 'auth.tokens.list': { tokens: [] },
};
const SCOPES: Record<string, string> = { 'pages.update': 'content', 'site.update': 'content', 'revisions.revert': 'content', batch: 'read', 'preview.render': 'read', 'redirects.set': 'design', 'redirects.delete': 'design', publish: 'publish', rollback: 'publish', 'history.restore': 'publish', 'auth.apps.revoke': 'read', 'auth.tokens.create': 'admin', 'auth.tokens.revoke': 'admin', 'auth.tokens.list': 'admin', 'site.domains.add': 'admin', 'site.domains.remove': 'admin', 'site.delete': 'admin' };

/** An answer that is a function gets the input. An answer that a command changes: write to `answers`, which is this very object. */
export function stage(ui: React.ReactNode, { settings = {}, domains = [], types = [], answers = {}, scopes = ['admin'], without = [], route = '', locale = 'en' }: Stage = {}) {
  const calls: [string, any][] = [];
  const now = { settings: { name: 'Demo', locales: ['en'], defaultLocale: 'en', timezone: 'UTC', ...settings } as any, version: 'v1', domains, locale };
  const all: Answers = { ...NONE, ...answers };
  const call = async (name: string, input: any = {}): Promise<any> => {
    calls.push([name, input]);
    if (name === 'site.get' && !all[name]) return { slug: 'demo', ...now };
    const x = all[name];
    return structuredClone(typeof x === 'function' ? await x(input, now) : x ?? {});
  };
  const names = [...new Set([...Object.keys(NONE), ...Object.keys(SCOPES), ...Object.keys(answers)])].filter((n) => !without.includes(n));
  const session = makeSession({ id: 'per_sam', name: 'Sam', scopes, site: 'demo' }, names.map((name) => ({ name, title: '', scope: (SCOPES[name] ?? 'read') as any, write: name in SCOPES })), () => {});
  replaceRoute(`#/s/demo/${route}`);
  const tree = () => {
    const site: SiteState = { slug: 'demo', info: { slug: 'demo', settings: structuredClone(now.settings), version: now.version, domains: [...now.domains], published: 1 }, types, error: undefined, reload: () => show(), renew: async () => show(), epoch: 0, locale: now.locale, setLocale: () => {}, call };
    return <ToastProvider><ConfirmProvider><SessionCtx.Provider value={session}><SiteCtx.Provider value={site}><LiveProvider>{ui}</LiveProvider></SiteCtx.Provider></SessionCtx.Provider></ConfirmProvider></ToastProvider>;
  };
  const view = render(tree());
  const show = () => act(() => view.rerender(tree()));
  return { now, show, answers: all, calls, sent: (name: string) => calls.filter(([x]) => x === name).map(([, input]) => input) };
}
export const press = async (name: string | RegExp) => fireEvent.click((await screen.findAllByRole('button', { name })).at(-1)!);
export const write = (el: HTMLElement, value: string) => fireEvent.change(el, { target: { value } });
