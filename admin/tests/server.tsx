// The server itself behind a screen: what others change meanwhile, and what it answers then, is what really happens.
import { render } from '@testing-library/react';
import { vi, type MockInstance } from 'vitest';
import { api, ApiError, type CommandInfo, type Scope } from '../src/lib/api';
import { LiveProvider } from '../src/lib/live';
import { replaceRoute } from '../src/lib/router';
import { makeSession, SessionCtx, SiteProvider, useSite } from '../src/lib/session';
import { ConfirmProvider, ToastProvider } from '../src/ui/kit';

interface Actor { id: string; name: string; scopes: Scope[]; site: null; via: 'http' }
export interface Env { ok: (name: string, input?: object, by?: Actor) => Promise<any>; run: (name: string, input?: object, by?: Actor) => Promise<any>; platform: { site: (slug: string) => any }; close: () => void }
/** The server and the helpers of its tests, by patterns that the type check does not follow: the admin is also built where those tests are not. */
const [helpers] = Object.values(import.meta.glob<{ makeEnv: (o: { now: () => Date; locales?: string[]; paypal?: string }) => Promise<Env> }>('../../tests/helpers.ts'));
const [registry] = Object.values(import.meta.glob<{ listCommands: () => CommandInfo[] }>('../../src/commands/registry.ts'));
const { makeEnv } = await helpers!();
/** `paypal`: the address of a practice PayPal. Its clock moves with each change: what happens in the same millisecond as the publish counts as published. */
export const start = (o: { locales?: string[]; paypal?: string } = {}) => { let clock = Date.now(); return makeEnv({ ...o, now: () => new Date(clock += 5) }); };

export const person = (name: string, scopes: Scope[] = ['admin']): Actor => ({ id: `per_${name.toLowerCase()}`, name, scopes, site: null, via: 'http' });
/** The screen of `me` on the website "demo"; `meanwhile` runs when a command arrives, before the server does it. */
export async function open(env: Env, ui: React.ReactNode, { me = person('Dana'), route = '', meanwhile }: { me?: Actor; route?: string; meanwhile?: (name: string, input: any) => unknown } = {}) {
  const { listCommands } = await registry!(), sent: [string, any][] = [];
  const call = async (name: string, input: Record<string, unknown> = {}) => {
    sent.push([name, input]);
    await meanwhile?.(name, input);
    const r = JSON.parse(JSON.stringify(await env.run(name, input, me)));
    if (!r.ok) throw new ApiError(r.error);
    return r.data;
  };
  (vi.isMockFunction(api.call) ? (api.call as unknown as MockInstance) : vi.spyOn(api, 'call')).mockImplementation(call as never);
  vi.stubGlobal('fetch', async () => new Response(null, { status: 404 }));
  replaceRoute(`#/s/demo/${route}`);
  const Loaded = () => { const site = useSite(); return site.error ? <p>{String(site.error)}</p> : site.info && site.types ? <LiveProvider>{ui}</LiveProvider> : null; }; // as in App.tsx
  const session = makeSession({ id: me.id, name: me.name, scopes: me.scopes, site: null }, listCommands().map(({ name, title, scope, write }) => ({ name, title, scope, write })), () => {});
  render(<ToastProvider><ConfirmProvider><SessionCtx.Provider value={session}><SiteProvider slug="demo"><Loaded /></SiteProvider></SessionCtx.Provider></ConfirmProvider></ToastProvider>);
  return { sent: (name: string) => sent.filter(([x]) => x === name).map(([, input]) => input) };
}
