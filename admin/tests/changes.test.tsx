// What is not live yet: told in words, with the old and new values; the panel that takes it back or publishes it; and the article that opens it.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { api, ApiError } from '../src/lib/api';
import { LiveProvider, useLive, useViewed } from '../src/lib/live';
import { changesOf, madeBy, sayTold, stories, tell, type Revision } from '../src/lib/log';
import { replaceRoute, setGuard } from '../src/lib/router';
import { directory } from '../src/lib/who';
import { makeSession, SessionCtx, SiteCtx, SiteProvider, useSite, type SiteState } from '../src/lib/session';
import ArticleEditor from '../src/screens/ArticleEditor';
import type { Entry, ItemType } from '../src/screens/shared';
import { ChangesPanel } from '../src/shell/Changes';
import { StateControl } from '../src/shell/State';
import { ConfirmProvider, ToastProvider } from '../src/ui/kit';
import { batch, refuseStale, refuseUsed } from './stage';

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

const prices = { id: 'manicure', name: 'Manicures', fields: [{ name: 'price', label: 'Price', type: 'money' }] } as ItemType;
const article = { id: 'article', name: 'Article', kind: 'article', url: '/blog/{slug}', fields: [{ name: 'summary', label: 'Summary', type: 'text' }] } as ItemType;
const LIVE = '2027-01-01T00:00:00Z';
const entry = (id: string, title: string, price: number) => JSON.stringify({ id, type: 'manicure', title, status: 'published', fields: { price } });
let n = 0;
const rev = (r: Partial<Revision>): Revision => ({ id: ++n, at: `2027-01-02T00:00:${String(n % 60).padStart(2, '0')}Z`, actor: 'Dana', by: { id: 'per_dana', kind: 'person', name: 'Dana' }, entity: 'entry', entityId: 'gel', change: 'update', needs: 'content', ...r });
const pending = (o: Record<string, unknown> = {}) => ({ live: 1, added: [], changed: [], removed: [], review: '1-a', ...o });

describe('in words', () => {
  it('a price has its old and new value, and the first change takes it back', () => {
    const revs = [rev({ before: entry('gel', 'Gel', 45), after: entry('gel', 'Gel', 46) }), rev({ before: entry('gel', 'Gel', 46), after: entry('gel', 'Gel', 48) })];
    const [c, ...more] = changesOf(pending({ changed: [{ kind: 'entry', id: 'gel', title: 'Gel', type: 'manicure' }] }), [...revs].reverse(), LIVE, [prices]);
    expect(more).toEqual([]);
    expect(c).toMatchObject({ kind: 'item', title: 'Gel', undo: [revs[0]!.id], details: [{ label: 'Price', as: 'money', before: 45, after: 48 }] });
    expect(tell([c!])).toEqual([{ k: 'log.prices', v: { n: 1, type: 'Manicures' }, kind: 'item' }]);
  });
  it('the settings are several things, and each goes back alone, exactly', () => {
    const was = { name: 'Studio', business: { phone: '+1', hours: [{ days: ['Mo'], opens: '09:00', closes: '18:00' }] }, logo: { src: '/media/a.svg' } };
    const is = { name: 'Studio', business: { phone: '+1', hours: [{ days: ['Mo'], opens: '10:00', closes: '18:00' }] }, logo: { src: '/media/b.svg', element: 'my-logo' }, announcement: { text: 'Closed on Monday' } };
    const list = changesOf(pending({ changed: [{ kind: 'settings', id: 'site' }] }), [rev({ entity: 'settings', entityId: 'site', before: JSON.stringify(was), after: JSON.stringify(is) })], LIVE, []);
    expect(Object.fromEntries(list.map((c) => [c.area, c.patch]))).toEqual({
      hours: { business: { hours: was.business.hours } }, line: { announcement: null }, logo: { logo: { src: '/media/a.svg', element: null } },
    });
  });
  it('a new page and the sections made for it are one change, with whoever worked on it last', () => {
    const page = (sections: string[]) => JSON.stringify({ id: 'team', title: 'Team', sections });
    const kim = { actor: 'Kim', who: { id: 'per_kim', name: 'Kim' } };
    const revs = [rev({ entity: 'page', entityId: 'team', change: 'create', after: page([]) }), rev({ entity: 'section', entityId: 'team-1', change: 'create', after: '<h1>Team</h1>' }),
      rev({ entity: 'page', entityId: 'team', after: page(['team-1']) }), rev({ entity: 'section', entityId: 'team-1', after: '<h1>Our team</h1>', ...kim }), rev({ entity: 'section', entityId: 'home-9', change: 'create', after: '<p>New</p>' })];
    const list = changesOf(pending({ added: [{ kind: 'page', id: 'team', title: 'Team', locale: 'vi' }, { kind: 'section', id: 'team-1', title: 'Team', on: 'page:team' }, { kind: 'section', id: 'home-9', title: 'Home', on: 'page:home' }] }), [...revs].reverse(), LIVE);
    expect(list.map((c) => [c.key, c.title, c.locale, c.who!.name, c.undo])).toEqual([['section:home-9', 'Home', undefined, 'Dana', [revs[4]!.id]], ['page:team', 'Team', 'vi', 'Kim', [revs[0]!.id, revs[1]!.id]]]);
  });
  it('a picture is a picture, a font has its name, and a colour is a colour: never a path or an id', () => {
    const look = (primary: string, family: string) => JSON.stringify({ colors: { primary, ink: '#111' }, fonts: { heading: { family }, body: { family: 'inter' } }, shape: { button: 'round' }, space: { section: '4rem' } });
    const photo = (src: string, h = 'Hi') => `<section><h1>${h}</h1><img src="${src}" alt="A room"></section>`;
    const list = changesOf(pending({ added: [{ kind: 'media', id: 'nails/a.jpg' }], changed: [{ kind: 'tokens', id: 'tokens' }, { kind: 'section', id: 'home-1', title: 'Home' }] }), [
      rev({ entity: 'media', entityId: 'nails/a.jpg', change: 'create', before: null, after: JSON.stringify({ path: 'nails/a.jpg', mime: 'image/jpeg' }) }),
      rev({ entity: 'tokens', entityId: 'tokens', before: look('#aa0000', 'inter'), after: look('#00aa00', 'playfair-display') }),
      rev({ entity: 'section', entityId: 'home-1', before: photo('/media/a.jpg'), after: photo('/media/b.jpg', 'Hello') }),
    ].reverse(), LIVE);
    expect(Object.fromEntries(list.map((c) => [c.key, c.details]))).toEqual({
      'media:nails/a.jpg': [{ as: 'picture', after: '/media/nails/a.jpg' }],
      'tokens:tokens': [{ key: 'design.color.primary', as: 'colour', before: '#aa0000', after: '#00aa00' }, { key: 'hist.font.heading', as: 'text', before: 'Inter', after: 'Playfair Display' }],
      'section:home-1': [{ key: 'area.section', as: 'text', before: 'Hi', after: 'Hello' }, { as: 'picture', before: '/media/a.jpg', after: '/media/b.jpg' }],
    });
  });
  it('an undo is called an undo, and what ended as it began is nothing', () => {
    const revs = [rev({ before: entry('gel', 'Gel', 45), after: entry('gel', 'Gel', 48) }), rev({ before: entry('gel', 'Gel', 48), after: entry('gel', 'Gel', 45) }), rev({ entityId: 'dip', before: entry('dip', 'Dip', 50), after: entry('dip', 'Dip', 55) })];
    const known = [...revs].reverse();
    const words = (list: Revision[]) => tell(changesOf(madeBy(list), list, undefined, [prices], known)).map((x) => sayTold((k, v) => `${k} ${v?.title ?? v?.n ?? ''}`, x));
    expect(words(known)).toEqual(['log.prices 1']); // Gel is as it was
    expect(words(known.slice(0, 2))).toEqual(['log.prices 1', 'log.undidOne Gel']); // the change itself was made on the day before
    known.unshift(rev({ before: entry('gel', 'Gel', 45), after: entry('gel', 'Gel', 48) }));
    expect(words(known.slice(0, 1))).toEqual(['log.prices 1']); // put back: it is a change again
    expect(words(known)).toEqual(['log.prices 2']);
    const line = (text: string) => JSON.stringify({ name: 'Demo', announcement: { text } });
    const settings = [rev({ entity: 'settings', entityId: 'site', before: line('A'), after: line('B') }), rev({ entity: 'settings', entityId: 'site', before: line('B'), after: line('A') })].reverse();
    expect(tell(changesOf(madeBy(settings.slice(0, 1)), settings.slice(0, 1), undefined, [], settings))).toEqual([{ k: 'log.undidOne', v: { title: '' }, kind: 'site', what: 'area.line' }]);
  });
  it('people and assistants of the same name stay two', () => {
    const who = directory([{ actor: 'Dana (per_dana)', via: 'http' }, { actor: 'Dana (tok_1)', via: 'mcp' }, { actor: 'Claude (tok_2)', via: 'mcp' }], []);
    expect(who('Dana', { id: 'per_dana', kind: 'person', name: 'Dana' })).toEqual({ id: 'per_dana', name: 'Dana' });
    expect(who('Dana', { id: 'tok_1', kind: 'token', name: 'Dana' })).toEqual({ id: 'tok_1', name: 'Dana', bot: true });
    expect(who('Dana')).toEqual({ name: 'Dana' }); // an old change without an id: nobody can say which
    expect(who('Claude')).toEqual({ id: 'tok_2', name: 'Claude', bot: true });
  });
  it('one story for each of them', () => {
    const revs = [rev({ entityId: 'a', before: entry('a', 'A', 1), after: entry('a', 'A', 2) }), rev({ entityId: 'b', actor: 'Claude', by: { id: 'app_1', kind: 'app', name: 'Claude', for: { id: 'per_dana', name: 'Dana' } }, before: entry('b', 'B', 1), after: entry('b', 'B', 2) })];
    const who = directory([], revs);
    const list = changesOf(pending({ changed: ['a', 'b'].map((id) => ({ kind: 'entry', id, title: id, type: 'manicure' })) }), revs.map((r) => ({ ...r, who: who(r.actor, r.by) })).reverse(), LIVE, [prices]);
    expect(stories(list).map((x) => [x.who!.name, !!x.who!.bot, x.changes.length])).toEqual([['Claude', true, 1], ['Dana', false, 1]]);
  });
});

/** A server with a draft: it answers what the state of the site is read from, and takes back and publishes. */
function open(ui: React.ReactNode, o: { me?: string; list?: any; revisions?: Revision[]; article?: Entry; scopes?: any[]; renew?: () => Promise<void>; answer?: (name: string, input: any, now: { list: any }) => any } = {}) {
  const calls: [string, any][] = [];
  const now = { list: o.list ?? pending() };
  let stored = o.article;
  const call = async (name: string, input: any = {}): Promise<any> => {
    calls.push([name, input]);
    const own = await o.answer?.(name, input, now);
    if (own !== undefined) return own;
    switch (name) {
      case 'publish.pending': return now.list;
      case 'revisions.list': return { revisions: [...(o.revisions ?? [])].reverse(), next: null };
      case 'history.list': return { snapshots: [{ id: 1, createdAt: LIVE, actor: 'Sam', message: '', published: true }] };
      case 'validate': return { errors: [], warnings: [] };
      case 'journal.list': return { entries: [] };
      case 'entries.get': return stored;
      case 'entries.update': stored = { ...stored!, ...input, updatedAt: 'v2' }; now.list = pending({ changed: [...now.list.changed, { kind: 'entry', id: input.id, title: stored!.title, type: 'article' }], review: '2-b' }); return stored;
      case 'publish': now.list = pending({ live: 2, review: '3-c' }); return { snapshot: 2 };
      case 'batch': return batch(call, input);
      default: return { entries: [], pages: [], leads: [], total: 0 };
    }
  };
  const settings = { name: 'Demo', locales: ['en'], defaultLocale: 'en', currency: 'USD', timezone: 'UTC' };
  const site: SiteState = { slug: 'demo', info: { slug: 'demo', settings, domains: [], published: 1 }, types: [prices, article], error: undefined, reload: () => {}, renew: o.renew ?? (async () => {}), epoch: 0, locale: 'en', setLocale: () => {}, call };
  const reads = ['publish.pending', 'revisions.list', 'history.list', 'validate', 'journal.list'].map((name) => ({ name, title: '', scope: 'read' as const, write: false }));
  const writes = [['entries.create', 'content'], ['entries.update', 'content'], ['revisions.revert', 'content'], ['site.update', 'content'], ['publish', 'publish']].map(([name, scope]) => ({ name: name!, title: '', scope: scope as any, write: true }));
  const session = makeSession({ id: o.me ?? 'per_sam', name: 'Dana', scopes: o.scopes ?? ['publish'], site: 'demo' }, [...reads, ...writes], () => {});
  const Panel = () => { const live = useLive(); return live.panel ? <ChangesPanel onClose={() => live.openPanel(false)} /> : null; };
  render(<ToastProvider><ConfirmProvider><SessionCtx.Provider value={session}><SiteCtx.Provider value={site}><LiveProvider><StateControl />{ui}<Panel /></LiveProvider></SiteCtx.Provider></SessionCtx.Provider></ConfirmProvider></ToastProvider>);
  return { sent: (name: string) => calls.filter(([x]) => x === name).map(([, input]) => input), now };
}
const press = async (name: string | RegExp) => fireEvent.click(await screen.findByRole('button', { name }));
const panel = async () => within(await screen.findByRole('dialog'));
const gel = { kind: 'entry', id: 'gel', title: 'Gel', type: 'manicure' };

describe('the state on a phone', () => {
  it('says at the top that all is live, with the way to the panel; while something waits the strip at the foot says it', async () => {
    const { now } = open(<><div data-testid="top"><StateControl at="top" /></div><div data-testid="foot"><StateControl at="foot" /></div></>, { list: pending() });
    const top = await within(await screen.findByTestId('top')).findByRole('button', { name: 'Everything is live' });
    expect(screen.getByTestId('foot').innerHTML).toBe('');
    fireEvent.click(top);
    expect((await panel()).getByRole('heading', { name: 'Everything is live' })).toBeTruthy();
    now.list = pending({ changed: [gel] });
    act(() => { window.dispatchEvent(new Event('focus')); });
    await within(screen.getByTestId('foot')).findByRole('button', { name: /not live yet/ });
    expect(screen.getByTestId('top').innerHTML).toBe('');
  });
});

describe('the panel', () => {
  const revisions = [rev({ before: entry('gel', 'Gel', 45), after: entry('gel', 'Gel', 48) })];

  it('Publish in the bar only opens it; the button in it publishes exactly this list', async () => {
    const { sent } = open(null, { list: pending({ changed: [gel] }), revisions });
    await press('Publish');
    const p = await panel();
    expect(p.getByText('Gel').closest('li')!.textContent).toContain('$45$48');
    expect(sent('publish')).toEqual([]);
    await press('Publish 1 change');
    await p.findByText('Your changes are live');
    expect(sent('publish')).toEqual([{ message: '', review: '1-a' }]);
  });
  it('names another person by name, never "You", also when both have the same name', async () => {
    open(null, { list: pending({ changed: [gel] }), revisions });
    await press('Publish');
    expect((await panel()).getByRole('heading', { name: 'Dana' })).toBeTruthy();
    cleanup();
    open(null, { me: 'per_dana', list: pending({ changed: [gel] }), revisions });
    await press('Publish');
    expect((await panel()).getByRole('heading', { name: 'You' })).toBeTruthy();
  });
  it('takes one change back', async () => {
    const { sent } = open(null, { list: pending({ changed: [gel] }), revisions });
    await press('Publish');
    await press('Undo: Gel');
    await waitFor(() => expect(sent('revisions.revert')).toEqual([{ id: revisions[0]!.id, force: true, keepSections: true }]));
  });
  it('a page that comes back leaves its line, and beside it what was changed before it was deleted', async () => {
    const page = (title: string) => JSON.stringify({ id: 'team', title, status: 'published', sections: [] }), of = { entity: 'page', entityId: 'team' };
    const revs = [rev({ ...of, before: page('Team'), after: page('Our team') }), rev({ ...of, change: 'delete', before: page('Our team'), after: null })], team = { kind: 'page', id: 'team', title: 'Team' };
    const { sent } = open(null, { list: pending({ removed: [team] }), revisions: revs, answer: (name, _input, now) => {
      if (name !== 'revisions.revert') return undefined;
      if (revs.length > 2) return { reverted: null };
      revs.push(rev({ ...of, change: 'create', before: null, after: page('Our team') }));
      now.list = pending({ changed: [{ ...team, title: 'Our team' }], review: '2-b' });
      return { revision: revs[2]!.id };
    } });
    await press('Publish');
    expect((await screen.findByRole('button', { name: 'Undo: Team' })).title).toBe('“Team” comes back.');
    await press('Undo: Team');
    expect(await screen.findByRole('button', { name: 'Undo: Our team' })).toBeTruthy();
    expect(sent('revisions.revert')).toEqual([{ id: revs[1]!.id, force: true, keepSections: true }]);
    await press('Put it back: Team');
    await waitFor(() => expect(sent('revisions.revert')[1]).toEqual({ id: revs[2]!.id, force: false, keepSections: true }));
    await screen.findByText('This is back already.');
  });
  const stale = (revs: Revision[]) => (name: string, input: any) => { if (name === 'batch') refuseStale(revs, input); };
  it('takes nothing back that somebody else saved since the list was read: it says who, and the fresh list comes', async () => {
    const dip = { ...gel, id: 'dip', title: 'Dip' }, kim = { actor: 'Kim', by: { id: 'per_kim', kind: 'person' as const, name: 'Kim' } };
    const revs = [rev({ entityId: 'dip', before: entry('dip', 'Dip', 50), after: entry('dip', 'Dip', 55) }), rev({ before: entry('gel', 'Gel', 45), after: entry('gel', 'Gel', 48) })];
    const { sent } = open(null, { list: pending({ changed: [gel, dip] }), revisions: revs, answer: stale(revs) });
    await press('Publish');
    await screen.findByRole('button', { name: 'Undo: Gel' });
    revs.push(rev({ before: entry('gel', 'Gel', 48), after: entry('gel', 'Gel', 60), ...kim }));
    await press('Undo all');
    await screen.findByText('Kim changed or published this while you were looking, so it stays as it is. The list is up to date again.');
    expect(sent('revisions.revert')).toEqual([]);
    expect(sent('batch').at(-1).ifUnchanged).toEqual({ revision: revs[1]!.id, live: 1, records: ['entry:gel', 'entry:dip'], undoes: [revs[1]!.id, revs[0]!.id], patches: [], uses: [] });
    const line = (name: string) => screen.getByText(name).closest('li')!.textContent;
    expect([line('Gel'), line('Dip')]).toEqual([expect.stringContaining('just saved$45$60'), expect.not.stringContaining('just saved')]);
    // Now the person has seen it.
    await waitFor(() => expect((screen.getByRole('button', { name: 'Undo: Gel' }) as HTMLButtonElement).disabled).toBe(false));
    await press('Undo: Gel');
    await waitFor(() => expect(sent('revisions.revert')).toEqual([{ id: revs[1]!.id, force: true, keepSections: true }]));
  });
  it('takes nothing back that is used elsewhere by now before somebody said so, also with all at once', async () => {
    const [offer, ask] = [{ entity: 'section', id: 'offer' }, { entity: 'form', id: 'ask' }], [home, team] = [{ entity: 'page', id: 'home', title: 'Start' }, { entity: 'page', id: 'team', title: 'Team' }];
    const uses = [{ ...team, gone: { ...offer, title: 'Winter offer' } }, { ...home, gone: ask }, { entity: 'menu', id: 'main:en', gone: ask }, { entity: 'settings', id: 'header.cta.href', gone: ask }];
    const revs = [rev({ entity: 'section', entityId: 'offer', change: 'create', before: null, after: '<section><h2>Winter offer</h2></section>' }), rev({ entity: 'form', entityId: 'ask', change: 'create', before: null, after: '{"kind":"contact","fields":[]}' })];
    const { sent } = open(null, { list: pending({ added: [{ kind: 'section', id: 'offer', title: 'Start', on: 'page:home' }, { kind: 'form', id: 'ask' }], changed: [] }), revisions: revs, answer: (name, input) => { if (name === 'batch') refuseUsed(uses, input); } });
    await press('Publish');
    await press('Undo all');
    const question = await screen.findByText(/^“Contact form” is also used here by now: Start, Menu: .+ and Button at the top\. After the undo it is missing there\. “Winter offer” is also used here by now: Team\. After the undo it is missing there\.$/);
    fireEvent.click(within(question.closest('dialog')!).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect((screen.getByRole('button', { name: 'Undo all' }) as HTMLButtonElement).disabled).toBe(false));
    expect(sent('revisions.revert')).toEqual([]);
    await press('Undo all');
    fireEvent.click(within((await screen.findByText(/used here by now/)).closest('dialog')!).getByRole('button', { name: 'Undo anyway' }));
    await waitFor(() => expect(sent('revisions.revert').map((x) => x.id)).toEqual([revs[1]!.id, revs[0]!.id]));
  });
  describe('a section that somebody else put on another page', () => {
    const KIM = { actor: 'Kim', by: { id: 'per_kim', kind: 'person' as const, name: 'Kim' } }, page = (id: string, title: string, ...sections: string[]) => JSON.stringify({ id, title, status: 'published', sections });
    const offer = { entity: 'section', entityId: 'offer', change: 'create' as const, before: null, after: '<section><h2>Winter offer</h2></section>' };
    const about = () => rev({ entity: 'page', entityId: 'about', before: page('about', 'About us', 'a'), after: page('about', 'About us', 'a', 'offer'), ...KIM });
    const lines = () => [...document.querySelectorAll('section.story')].map((x) => [x.querySelector('h3')!.textContent, ...[...x.querySelectorAll('.ch-t > span')].map((y) => y.textContent)]);
    const aboutUs = { kind: 'page', id: 'about', title: 'About us' }, uses = [{ entity: 'page', id: 'about', title: 'About us', gone: { entity: 'section', id: 'offer', title: 'Winter offer' } }];
    it('goes with its new page only after a question, and whoever put it there has a line', async () => {
      const gift = { entity: 'page', entityId: 'gift' }, menu = { entity: 'menu', id: 'main:en', gone: { entity: 'page', id: 'gift', title: 'Gift vouchers' } };
      const revs = [rev({ ...gift, change: 'create', before: null, after: page('gift', 'Gift vouchers') }), rev({ ...offer, step: 's' }), rev({ ...gift, before: page('gift', 'Gift vouchers'), after: page('gift', 'Gift vouchers', 'offer'), step: 's' }), about()];
      const { sent } = open(null, { list: pending({ added: [{ kind: 'page', id: 'gift', title: 'Gift vouchers' }, { kind: 'section', id: 'offer', title: 'Gift vouchers', on: 'page:gift' }], changed: [aboutUs] }), revisions: revs, answer: (name, input) => { if (name === 'batch') refuseUsed([menu, ...uses], input); } });
      await press('Publish');
      await screen.findByRole('button', { name: 'Undo: Gift vouchers' });
      expect(lines()).toEqual([['Kim', 'About us'], ['Dana', 'Gift vouchers']]);
      await press('Undo: Gift vouchers');
      const question = await screen.findByText(/^“Gift vouchers” is also used here by now: Menu: .+\. After the undo it is missing there\. “Winter offer” is also used here by now: About us\. After the undo it is missing there\.$/);
      expect(sent('batch')[0].ifUnchanged).toMatchObject({ undoes: [revs[0]!.id, revs[1]!.id], uses: [] });
      fireEvent.click(within(question.closest('dialog')!).getByRole('button', { name: 'Undo anyway' }));
      await waitFor(() => expect(sent('revisions.revert')).toHaveLength(1));
    });
    it('is a line of its own beside the page, also when it is on no other one', async () => {
      const revs = [rev(offer), about()], { sent } = open(null, { list: pending({ added: [{ kind: 'section', id: 'offer', title: 'About us', on: 'page:about' }], changed: [aboutUs] }), revisions: revs, answer: (name, input) => { if (name === 'batch') refuseUsed(uses, input); } });
      await press('Publish');
      await screen.findByRole('button', { name: 'Undo: About us' });
      expect(lines()).toEqual([['Kim', 'About us'], ['Dana', 'Section “Winter offer” on “About us”']]);
      await press('Undo: Section “Winter offer” on “About us”');
      await screen.findByText('“Winter offer” is also used here by now: About us. After the undo it is missing there.');
      await press('Cancel');
      await waitFor(() => expect((screen.getByRole('button', { name: 'Undo: About us' }) as HTMLButtonElement).disabled).toBe(false));
      // Whoever takes the page back leaves the section to the one who made it.
      await press('Undo: About us');
      await waitFor(() => expect(sent('batch').at(-1).ifUnchanged.undoes).toEqual([revs[1]!.id]));
    });
    it('goes after the pages, so that a page that comes back still has it', async () => {
      const gift = { entity: 'page', entityId: 'gift' };
      const revs = [rev({ ...offer, step: 's' }), rev({ entity: 'page', entityId: 'home', before: page('home', 'Start', 'a'), after: page('home', 'Start', 'a', 'offer'), step: 's' }), rev({ ...gift, change: 'create', before: null, after: page('gift', 'Gift vouchers', 'offer') }), rev({ entity: 'section', entityId: 'offer', before: offer.after, after: '<section><h2>Winter</h2></section>' })];
      const { sent } = open(null, { list: pending({ added: [{ kind: 'page', id: 'gift', title: 'Gift vouchers' }, { kind: 'section', id: 'offer', title: 'Start', on: 'page:home' }], changed: [{ kind: 'page', id: 'home', title: 'Start' }] }), revisions: revs });
      await press('Publish');
      await press('Undo all');
      await waitFor(() => expect(sent('revisions.revert').map((x) => x.id)).toEqual([revs[2]!.id, revs[0]!.id]));
    });
  });
  it('takes no language back before somebody said that what is written in it goes too', async () => {
    const set = (...locales: string[]) => JSON.stringify({ name: 'Demo', defaultLocale: 'en', locales });
    const uses = [{ entity: 'page', id: 'om', title: 'Om oss', gone: { entity: 'settings', id: 'locales' } }];
    const { sent } = open(null, { list: pending({ changed: [{ kind: 'settings', id: 'site' }] }), revisions: [rev({ entity: 'settings', entityId: 'site', before: set('en'), after: set('en', 'nb') })], answer: (name, input) => { if (name === 'batch') refuseUsed(uses, input); } });
    await press('Publish');
    await press(/^Undo: /);
    const question = await screen.findByText('Visitors will no longer see what is written in the language that goes away: Om oss. It stays stored.');
    expect([sent('site.update'), sent('batch')[0].ifUnchanged]).toEqual([[], expect.objectContaining({ undoes: [], patches: [{ locales: ['en'] }] })]);
    fireEvent.click(within(question.closest('dialog')!).getByRole('button', { name: 'Undo anyway' }));
    await waitFor(() => expect(sent('site.update')).toEqual([{ patch: { locales: ['en'] } }]));
  });
  it('takes many back in several goes, and stops where somebody saved in between', async () => {
    const ids = Array.from({ length: 60 }, (_, i) => `p${i}`), revs = ids.map((id) => rev({ entityId: id, at: '2027-01-02T00:00:00Z', before: entry(id, id, 1), after: entry(id, id, 2) })), refuse = stale(revs);
    const { sent } = open(null, { list: pending({ changed: ids.map((id) => ({ ...gel, id, title: id })) }), revisions: revs, answer: (name, input) => {
      const no = refuse(name, input);
      // Each undo is a revision too, which the next go knows; after the first go somebody else saves the last record.
      if (name === 'revisions.revert') { const r = revs.find((x) => x.id === input.id)!; revs.push(rev({ entityId: r.entityId, before: r.after, after: r.before })); return { revision: revs.at(-1)!.id }; }
      if (name === 'revisions.list' && input.limit === 1 && sent('batch').length === 1) { const last = revs.at(-1)!; revs.push(rev({ entityId: 'p59', before: entry('p59', 'p59', 2), after: entry('p59', 'p59', 3), actor: 'Kim', by: { id: 'per_kim', kind: 'person', name: 'Kim' } })); return { revisions: [last] }; }
      return no;
    } });
    await press('Publish');
    await press('Undo all');
    await screen.findByText(/^Kim changed or published this/);
    expect(sent('batch').map((x) => [x.ops.length, x.ifUnchanged.records.length])).toEqual([[51, 60], [11, 10]]);
    expect(sent('revisions.revert')).toHaveLength(50);
  });
  it('puts nothing back over what somebody else saved since, and takes a section along that came back with a page', async () => {
    const page = JSON.stringify({ id: 'team', title: 'Team', status: 'published', sections: ['s'] }), of = { entity: 'page', entityId: 'team' };
    const revs = [rev({ ...of, change: 'delete', before: page, after: null })], refuse = stale(revs);
    const { sent } = open(null, { list: pending({ removed: [{ kind: 'page', id: 'team', title: 'Team' }] }), revisions: revs, answer: (name, input, now) => {
      if (name !== 'revisions.revert') return refuse(name, input);
      revs.push(rev({ entity: 'section', entityId: 's', change: 'create', after: '<p>Hi</p>' }), rev({ ...of, change: 'create', after: page }));
      now.list = pending({ review: '2-b' });
      return { revision: revs[2]!.id, along: [{ revision: revs[1]!.id, change: 'create' }, { revision: 999, change: 'update' }] };
    } });
    await press('Publish');
    await press('Undo: Team');
    const again = await screen.findByRole('button', { name: 'Put it back: Team' }) as HTMLButtonElement;
    await waitFor(() => expect(again.disabled).toBe(false));
    revs.push(rev({ entity: 'section', entityId: 's', before: '<p>Hi</p>', after: '<p>Hello</p>', actor: 'Kim', by: { id: 'per_kim', kind: 'person', name: 'Kim' } }));
    fireEvent.click(again);
    await screen.findByText(/^Kim changed or published this/);
    expect(sent('revisions.revert')).toHaveLength(1);
    await waitFor(() => expect(again.disabled).toBe(false));
    fireEvent.click(again);
    await waitFor(() => expect(sent('revisions.revert')[1]).toEqual({ id: revs[2]!.id, with: [revs[1]!.id], force: false, keepSections: true }));
  });
  it('a part of the settings goes by its own values, and somebody who published meanwhile is named too', async () => {
    const line = (text: string) => JSON.stringify({ name: 'Demo', announcement: { text } });
    const { sent, now } = open(null, { me: 'per_dana', list: pending({ changed: [{ kind: 'settings', id: 'site' }] }), revisions: [rev({ entity: 'settings', entityId: 'site', before: line('A'), after: line('B') })], answer: (name, _input, x) => {
      if (name === 'history.list' && x.list.live === 2) return { snapshots: [{ id: 2, createdAt: LIVE, actor: 'Dana', message: '', published: true }] };
      if (name === 'batch') { x.list = pending({ live: 2, review: '2-b' }); throw new ApiError({ code: 'changed_since', message: 'no', data: { newer: [], live: 2 } }); }
      return undefined;
    } });
    await press('Publish');
    await press(/^Undo: /);
    await screen.findByText(/^You changed or published this in another window/);
    expect(sent('batch')[0]).toMatchObject({ ifUnchanged: { live: 1, records: ['settings:announcement.text'] }, ops: [{ cmd: 'site.update', input: { patch: { announcement: { text: 'A' } } } }, { cmd: 'revisions.list' }] });
    expect(now.list.live).toBe(2);
    expect((await panel()).getByRole('heading', { name: 'Everything is live' })).toBeTruthy();
  });
  it('asks before a list goes away on whose article somebody is writing', async () => {
    const type = { kind: 'type', id: 'article', title: 'Article' }, made = rev({ entity: 'type', entityId: 'article', change: 'create', after: JSON.stringify(article) });
    const { sent } = open(null, { scopes: ['admin'], list: pending({ added: [type], changed: [gel] }), revisions: [rev({ before: entry('gel', 'Gel', 45), after: entry('gel', 'Gel', 48) }), made] });
    replaceRoute('#/s/demo/blog/new');
    const done = setGuard(async () => true);
    await press('Publish');
    await press('Undo: Articles');
    await screen.findByText('Leave without saving? Your changes will be lost.');
    await press('Cancel');
    expect(sent('batch')).toEqual([]);
    // Another change leaves the text alone, and asks nothing.
    await press('Undo: Gel');
    await waitFor(() => expect(sent('batch')).toHaveLength(1));
    await waitFor(() => expect((screen.getByRole('button', { name: 'Undo: Articles' }) as HTMLButtonElement).disabled).toBe(false));
    await press('Undo: Articles');
    await press('Leave');
    await waitFor(() => expect(sent('revisions.revert').at(-1).id).toBe(made.id));
    done();
    replaceRoute('#/');
  });
  it('names a link of the settings that leads nowhere, with the way to it, and lets the publish go on', async () => {
    const dead = (where: string) => ({ code: 'broken_link', message: '', fix: '', where, data: { to: '/contact' } });
    open(null, { list: pending({ changed: [gel] }), revisions, answer: (name) => (name === 'validate' ? { errors: [], warnings: [dead('settings.header.cta'), dead('settings.announcement'), { code: 'icon_not_set', message: '', fix: '', where: 'settings.icon' }] } : undefined) });
    await press('Publish');
    const note = (await screen.findByText('Does not stop the publish, but needs a look')).closest('.note') as HTMLElement;
    expect(within(note).getAllByRole('listitem').map((x) => x.textContent)).toEqual([expect.stringContaining('“Button at the top” leads to /contact, but there is no page there.'), expect.stringContaining('“Line at the top” leads to /contact')]);
    expect(within(note).getAllByRole('link').map((x) => x.getAttribute('href'))).toEqual([expect.stringMatching(/\/settings\/buttons$/), expect.stringMatching(/\/business$/)]);
    expect((screen.getByRole('button', { name: 'Publish 1 change' }) as HTMLButtonElement).disabled).toBe(false);
  });
  it('what was taken back stays in its place and can be put back; the screen behind reads again, and a second tap takes nothing else', async () => {
    const dip = { ...gel, id: 'dip', title: 'Dip' };
    const both = [rev({ entityId: 'dip', before: entry('dip', 'Dip', 50), after: entry('dip', 'Dip', 55) }), ...revisions];
    const renew = vi.fn(async () => {});
    const { sent, now } = open(null, { list: pending({ changed: [gel, dip] }), revisions: both, renew, answer: (name, input) => {
      if (name === 'revisions.revert') { now.list = pending({ changed: input.id > 900 ? [gel, dip] : [dip], review: `r${input.id}` }); return { revision: input.id > 900 ? 903 : 901, with: [{ revision: 902 }] }; }
      return undefined;
    } });
    await press('Publish');
    const arrow = await screen.findByRole('button', { name: 'Undo: Gel' });
    const order = () => [...document.querySelectorAll('.ch-t')].map((x) => x.textContent);
    const before = order();
    fireEvent.click(arrow);
    fireEvent.click(arrow);
    const again = await screen.findByRole('button', { name: 'Put it back: Gel' });
    await waitFor(() => expect(renew).toHaveBeenCalledOnce());
    expect(sent('revisions.revert')).toEqual([{ id: revisions[0]!.id, force: true, keepSections: true }]);
    expect([order(), again.closest('li')!.textContent]).toEqual([before, expect.stringContaining('Undone.')]);
    expect(screen.queryByRole('button', { name: 'Undo: Gel' })).toBe(null);
    await screen.findByRole('button', { name: 'Publish 1 change' });
    await waitFor(() => expect((again as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(again);
    await screen.findByRole('button', { name: 'Undo: Gel' });
    expect(sent('revisions.revert').slice(1)).toEqual([{ id: 901, with: [902], force: false, keepSections: true }]);
    await screen.findByRole('button', { name: 'Publish 2 changes' });
  });
  it('the last one taken back: everything is live, and it can still be put back', async () => {
    const { now } = open(null, { list: pending({ changed: [gel] }), revisions, answer: (name) => {
      if (name !== 'revisions.revert') return undefined;
      now.list = pending({ review: '2-b' });
      return { revision: 901 };
    } });
    await press('Publish');
    await press('Undo: Gel');
    const p = await panel();
    await p.findByRole('heading', { name: 'Everything is live' });
    expect(p.getByRole('button', { name: 'Put it back: Gel' })).toBeTruthy();
    expect(p.queryByRole('button', { name: /^Publish/ })).toBe(null);
  });
  it('the open screen starts anew with what is stored after an undo, unless somebody is typing there', async () => {
    let name = 'Old';
    vi.spyOn(api, 'call').mockImplementation(async (cmd: string) => (cmd === 'site.get' ? { slug: 'demo', settings: { name, locales: ['en'], defaultLocale: 'en', timezone: 'UTC' }, domains: [], published: 1 } : { types: [] }) as any);
    const Look = () => { const site = useSite(); return site.info ? <button onClick={() => void site.renew()}>{`${site.info.settings.name} ${site.epoch}`}</button> : null; };
    render(<SessionCtx.Provider value={makeSession({ id: 't', name: 'n', scopes: ['content'], site: null }, [], () => {})}><SiteProvider slug="demo"><Look /></SiteProvider></SessionCtx.Provider>);
    const button = await screen.findByRole('button', { name: 'Old 0' });
    name = 'New';
    fireEvent.click(button);
    await screen.findByRole('button', { name: 'New 1' });
    const done = setGuard(async () => true); // typed text that is not saved
    name = 'Newer';
    fireEvent.click(button);
    await screen.findByRole('button', { name: 'Newer 1' }); // read again, but the screen with the text stays
    done();
  });
  it('shows, when it is opened, what an assistant did since the screen was read', async () => {
    const { now } = open(null, { list: pending({ changed: [gel] }), revisions });
    await screen.findByText('1 change is not live yet');
    now.list = pending({ changed: [gel, { kind: 'page', id: 'about', title: 'By an assistant' }], review: '2-b' });
    const later = Date.now() + 5000;
    vi.spyOn(Date, 'now').mockReturnValue(later);
    await press('Publish');
    await (await panel()).findByText('By an assistant');
  });
  it('publishes nothing when somebody saved meanwhile, and marks what is new', async () => {
    const late = { kind: 'page', id: 'about', title: 'Edited later' };
    const { sent } = open(null, { list: pending({ changed: [gel] }), revisions, answer: (name, input, now) => {
      if (name !== 'publish' || input.review !== '1-a') return undefined;
      now.list = pending({ changed: [gel, late], review: '2-b' });
      throw new ApiError({ code: 'draft_changed', message: 'no' });
    } });
    await press('Publish');
    await press('Publish 1 change');
    const p = await panel();
    expect((await p.findByText('Edited later')).closest('li')!.textContent).toContain('just saved');
    expect(p.getByText('Gel').closest('li')!.textContent).not.toContain('just saved');
    expect(p.getByRole('alert').textContent).toContain('nothing was published');
    await press('Publish 2 changes');
    await p.findByText('Your changes are live');
    expect(sent('publish').map((x) => x.review)).toEqual(['1-a', '2-b']);
  });
  it('lists every one of 101 changes', async () => {
    open(null, { list: pending({ changed: Array.from({ length: 101 }, (_, i) => ({ kind: 'page', id: `p${i}`, title: `Page ${i}` })) }) });
    await press('Publish');
    expect((await panel()).getAllByText(/^Page \d+$/)).toHaveLength(101);
  });
  it('without the right to publish it shows the changes and says who does it', async () => {
    open(null, { scopes: ['content'], list: pending({ changed: [gel] }), revisions });
    await press(/1 change is not live yet/);
    expect((await panel()).getByText(/Somebody who may publish/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /^Publish/ })).toBeNull();
  });
});

it('"View site" opens the page that is open here, once visitors can open it too', async () => {
  const At = () => { useViewed('page:about', '/about', true); return <i data-testid="at">{useLive().viewed}</i>; };
  const at = (list: any, text: string) => { open(<At />, { list }); return waitFor(() => expect(screen.getByTestId('at').textContent).toBe(text)).then(cleanup); };
  await at(pending(), '/about');
  await at(pending({ changed: [{ kind: 'page', id: 'about', title: 'About' }] }), '/about');
  open(<At />, { list: pending({ added: [{ kind: 'page', id: 'about', title: 'About' }] }) });
  await screen.findByText('1 change is not live yet');
  expect(screen.getByTestId('at').textContent).toBe('/');
});

describe('Publish on an article', () => {
  const draft = { id: 'a', type: 'article', locale: 'en', group: 'a', slug: 'a', title: 'Winter colours', status: 'draft', order: 0, path: null, date: '2027-01-01', updatedAt: 'v1', fields: {} } as Entry;
  it('saves it and opens the panel with it on top; nothing is live before the button there', async () => {
    const { sent } = open(<ArticleEditor id="a" />, { article: draft, list: pending({ changed: [gel] }), revisions: [rev({ before: entry('gel', 'Gel', 45), after: entry('gel', 'Gel', 48) })] });
    const field = await screen.findByLabelText('Title');
    await screen.findByText('1 change is not live yet');
    fireEvent.click(screen.getAllByRole('button', { name: 'Publish' }).at(-1)!);
    const p = await panel();
    expect(sent('entries.update')).toEqual([{ id: 'a', ifUpdatedAt: 'v1', status: 'published' }]);
    expect(p.getAllByText(/^(Winter colours|Gel)$/).map((x) => x.textContent)).toEqual(['Winter colours', 'Gel']);
    expect(sent('publish')).toEqual([]);
    expect((field as HTMLInputElement).value).toBe('Winter colours');
    await press('Publish 2 changes');
    await waitFor(() => expect(sent('publish')).toEqual([{ message: '', review: '2-b' }]));
  });
  it('the preview shows what is typed and not saved, and stays as it was while something is half done', async () => {
    (window as any).happyDOM.settings.disableIframePageLoading = true;
    vi.stubGlobal('ResizeObserver', class { observe() { /* no layout here */ } disconnect() { /* no layout here */ } });
    const { sent } = open(<ArticleEditor id="a" />, { article: { ...draft, path: '/blog/a' }, answer: (name, input) => {
      if (name !== 'preview.render') return undefined;
      if (input.entry.title === 'Half') throw new ApiError({ code: 'field_invalid', message: 'no' });
      return { html: `<html lang="en"><body>${input.entry.title ?? 'Winter colours'}</body></html>` };
    } });
    const field = await screen.findByLabelText('Title'), last = () => sent('preview.render').at(-1)?.entry;
    fireEvent.click(screen.getAllByRole('button', { name: 'Preview' })[0]!);
    await waitFor(() => expect(last()).toEqual({ id: 'a' }));
    fireEvent.change(field, { target: { value: 'Spring colours' } });
    await waitFor(() => expect(last()).toEqual({ id: 'a', title: 'Spring colours' }));
    fireEvent.change(field, { target: { value: 'Half' } });
    await waitFor(() => expect(last()).toEqual({ id: 'a', title: 'Half' }));
    await screen.findByText('The preview waits: something is still empty or not complete.');
    expect([screen.queryByRole('alert'), sent('entries.update')]).toEqual([null, []]);
    fireEvent.change(field, { target: { value: 'Whole again' } });
    await waitFor(() => expect(screen.queryByText(/^The preview waits/)).toBe(null));
    // As a visitor: the saved page with its scripts, and a word that it is the saved one.
    await press('As a visitor');
    await screen.findByText('Your changes show here after you save');
  });
  it('opens nothing when somebody else changed the article and the person keeps theirs', async () => {
    const { sent } = open(<ArticleEditor id="a" />, { article: draft, answer: (name, input) => {
      if (name === 'entries.update' && input.ifUpdatedAt === 'v1') throw new ApiError({ code: 'entry_changed', message: 'no' });
      return undefined;
    } });
    await screen.findByLabelText('Title');
    fireEvent.click(screen.getByRole('button', { name: 'Publish' }));
    await screen.findByText(/Somebody else changed this article/);
    await press('Cancel');
    expect([sent('publish'), screen.queryByRole('dialog')]).toEqual([[], null]);
  });
});
