// Assistants and keys: the address to connect with, who has access and what each did last, the end of it, and a new key that is shown once.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { api, ApiError } from '../src/lib/api';
import Agents from '../src/screens/Agents';
import { press, stage } from './stage';

beforeEach(() => { vi.spyOn(api, 'call').mockResolvedValue({ tokens: [] }); });
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

const APPS = [
  { id: 'app_1', name: 'ChatGPT', scope: 'design', key: 'owner', keyId: 'tok_1', createdAt: '2027-01-01T00:00:00Z', lastUsedAt: new Date().toISOString() },
  { id: 'app_2', name: 'Claude', scope: 'publish', key: 'Ann Miller', keyId: 'per_1', createdAt: '2027-01-01T00:00:00Z' },
];
const row = (name: string) => screen.getByText(name).closest('tr')!;

describe('the address to connect with', () => {
  const connect = async (domains: string[], settings = {}) => {
    stage(<Agents />, { domains, settings, route: 'agents/connect', scopes: ['read'] });
    await screen.findByRole('heading', { name: 'Connect an assistant' });
    const tab = (name: string) => fireEvent.click(screen.getByRole('tab', { name }));
    return { tab, address: () => document.querySelector('.cn code')!.textContent, config: () => document.querySelector('pre.code')!.textContent!, guide: () => screen.getByRole('link', { name: 'Guide for assistants' }).getAttribute('href') };
  };
  it('for ChatGPT and Claude: the domain of the site with the steps, and a warning when it has none', async () => {
    const { tab, address } = await connect(['example.com']);
    for (const [name, link] of [['ChatGPT', 'https://chatgpt.com/plugins'], ['Claude', 'https://claude.ai/customize/connectors']] as const) {
      tab(name);
      expect(address()).toBe('https://example.com/mcp');
      expect(screen.getByRole('link', { name: `Open ${name}` }).getAttribute('href')).toBe(link);
      expect(document.querySelectorAll('.cn>li')).toHaveLength(5);
      expect(screen.queryByRole('radio')).toBe(null);
      expect(screen.queryByText(/come over the internet/)).toBe(null);
      // What it needs stands beside the choice, and nothing here leads away to a guide for programmers.
      expect(document.querySelector('[role=tablist]')!.compareDocumentPosition(document.querySelector('.cn-plan')!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      expect(document.querySelector('.cn-plan')!.compareDocumentPosition(document.querySelector('.cn')!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      expect(document.querySelector('a[href*="github"]')).toBe(null);
      expect(screen.getByRole('heading', { name: 'If it does not connect' })).toBeTruthy();
    }
    cleanup();
    const none = await connect([]);
    expect(none.address()).toBe(`${location.origin}/mcp`);
    expect(screen.getByText(/come over the internet/)).toBeTruthy();
  });
  it('for another program: the one the admin is open on, and the domain as a second choice', async () => {
    const { tab, config, guide } = await connect(['example.com']);
    tab('Another program');
    expect(config()).toContain(` ${location.origin}/mcp `);
    expect(config()).toContain('X-Keelzen-Site: demo');
    fireEvent.click(screen.getByRole('radio', { name: /example\.com/ }));
    expect(config()).toContain(' https://example.com/mcp ');
    expect(config()).not.toContain('X-Keelzen-Site');
    expect(guide()).toBe('https://example.com/_kz/agent/SKILL.md');
    await press('Cursor');
    expect(JSON.parse(config()).mcpServers.demo.url).toBe('https://example.com/mcp');
  });
  it('of several domains it is the main one, and never one that is not among them', async () => {
    const of = ['old.example.com', 'www.example.com'];
    expect((await connect(of, { primaryDomain: 'www.example.com' })).address()).toBe('https://www.example.com/mcp');
    cleanup();
    expect((await connect(of, { primaryDomain: 'elsewhere.example.com' })).address()).toBe('https://old.example.com/mcp');
  });
  it('without a domain there is nothing to choose', async () => {
    const { tab, config } = await connect([]);
    tab('Another program');
    expect(config()).toContain(` ${location.origin}/mcp `);
    expect(screen.queryByRole('radio')).toBe(null);
  });
  it('greets an assistant that connects while the steps are open', async () => {
    const { answers } = stage(<Agents />, { route: 'agents/connect', answers: { 'auth.apps.list': { apps: [] } } });
    await screen.findByRole('tab', { name: 'ChatGPT' });
    await new Promise((r) => setTimeout(r, 20));
    answers['auth.apps.list'] = { apps: [APPS[1]] };
    fireEvent.focus(window);
    expect((await screen.findByText('Claude is connected.')).closest('.note')!.textContent).toContain('What it may do: Change and publish.');
  });
});

describe('who has access', () => {
  it('nothing yet: the steps to connect stand there at once', async () => {
    stage(<Agents />, { route: 'agents' });
    expect(await screen.findByRole('heading', { name: 'Connect your first assistant' })).toBeTruthy();
    expect(screen.getByRole('tab', { name: 'ChatGPT' })).toBeTruthy();
    cleanup();
    // One works here already, with a key from the list below: the steps are for another one.
    const by = { id: 'tok_1', kind: 'token', name: 'Desk' }, change = { id: 1, at: '2027-01-02T00:00:00Z', actor: 'Desk', by, entity: 'page', entityId: 'about', change: 'update', needs: 'content', before: '{"title":"About"}', after: '{"title":"About us"}' };
    stage(<Agents />, { route: 'agents', answers: { 'revisions.list': { revisions: [change], next: null }, 'journal.list': { entries: [{ actor: 'Desk (tok_1)', via: 'mcp', at: '2027-01-02T00:00:00Z', command: 'pages.update', ok: true }] } } });
    expect(await screen.findByRole('heading', { name: 'Connect an assistant' })).toBeTruthy();
  });
  it('each app says for whom, what it may do and what it did last; its access ends after a question', async () => {
    const change = (price: number) => JSON.stringify({ id: 'gel', type: 'manicure', title: 'Gel', status: 'published', fields: { price } });
    const { answers, sent } = stage(<Agents />, {
      route: 'agents', scopes: ['publish'], types: [{ id: 'manicure', name: 'Manicures', fields: [{ name: 'price', label: 'Price', type: 'money' }] }],
      answers: {
        'auth.apps.list': { apps: APPS }, 'auth.apps.revoke': () => { answers['auth.apps.list'] = { apps: [APPS[1]] }; answers['revisions.list'] = { revisions: [], next: null }; return {}; },
        'revisions.list': { revisions: [{ id: 1, at: '2027-01-02T00:00:00Z', actor: 'ChatGPT', by: { id: 'app_1', kind: 'app', name: 'ChatGPT' }, entity: 'entry', entityId: 'gel', change: 'update', needs: 'content', before: change(45), after: change(48) }], next: null },
      },
    });
    expect((await screen.findByText('Connected with the key “owner”')).closest('tr')).toBe(row('ChatGPT'));
    expect(row('ChatGPT').textContent).toContain('Change the design too, but not publish');
    expect(row('Claude').textContent).toMatch(/Connected by Ann Miller.*Change and publish.*Not used yet/);
    await waitFor(() => expect(row('ChatGPT').textContent).toContain('Changed 1 price in Manicures'));
    expect(within(row('ChatGPT')).getByRole('link', { name: 'All changes by ChatGPT' }).getAttribute('href')).toBe('#/s/demo/history/changes?who=app_1');
    fireEvent.click(within(row('ChatGPT')).getByRole('button'));
    await screen.findByText(/^End the access of “ChatGPT”\?/);
    expect(sent('auth.apps.revoke')).toEqual([]);
    await press('End access');
    await waitFor(() => expect(screen.queryByText('ChatGPT')).toBe(null));
    expect(sent('auth.apps.revoke')).toEqual([{ id: 'app_1' }]);
  });
  it('below the role Admin it lists the assistants at work, never "your first", and says who can end them', async () => {
    const revision = { id: 1, at: '2027-01-02T00:00:00Z', actor: 'ChatGPT', by: { id: 'app_9', kind: 'app', name: 'ChatGPT', for: { id: 'per_1', name: 'Ann Miller' } }, entity: 'page', entityId: 'about', change: 'update', needs: 'content', before: '{"title":"About"}', after: '{"title":"About us"}' };
    stage(<Agents />, { route: 'agents', scopes: ['publish'], without: ['auth.tokens.list'], answers: { 'auth.apps.list': { apps: [] }, 'revisions.list': { revisions: [revision, { ...revision, id: 2, actor: 'Claude', by: { id: 'app_8', kind: 'app', name: 'Claude', ended: true } }], next: null } } });
    await screen.findByText('ChatGPT', { selector: 'td *' });
    expect(row('ChatGPT').textContent).toMatch(/Connected by Ann Miller.*An admin can end this access\./);
    expect(within(row('ChatGPT')).queryByRole('button')).toBe(null);
    expect(screen.queryByText('Connect your first assistant')).toBe(null);
    expect([...document.querySelectorAll('td b')].map((x) => x.textContent)).toEqual(['ChatGPT']); // the other one has no access any more
  });
  it('the end of a key names the assistants that stop with it; nobody ends the key they work with', async () => {
    const key = (id: string, name: string, more = {}) => ({ id, name, scopes: ['read'], site: 'demo', createdAt: '2027-01-01T00:00:00Z', ...more });
    const revoked: unknown[] = [];
    vi.spyOn(api, 'call').mockImplementation(async (name, input) => { if (name === 'auth.tokens.revoke') revoked.push(input); return { tokens: [key('tok_1', 'owner', { scopes: ['admin'], site: null }), key('per_sam', 'Mine')] } as any; });
    stage(<Agents />, { route: 'agents', answers: { 'auth.apps.list': { apps: APPS } } });
    await screen.findByText('Mine');
    expect(row('Mine').textContent).toContain('you');
    expect(within(row('Mine')).queryByRole('button')).toBe(null);
    expect(row('owner').textContent).toMatch(/Every website on this server.*Everything, on every website/);
    fireEvent.click(within(row('owner')).getByRole('button'));
    expect((await screen.findByText(/^End the key “owner”\?/)).textContent).toContain('so do the assistants connected with it: ChatGPT.');
    await press('End the key');
    await waitFor(() => expect(revoked).toEqual([{ id: 'tok_1' }]));
  });
});

it('a new key is shown once: closing without a copy asks, and the settings for a program have it', async () => {
  const made: any[] = [];
  vi.spyOn(api, 'call').mockImplementation(async (name, input) => { if (name === 'auth.tokens.create') { made.push(input); return { token: 'kz_new' } as any; } return { tokens: [] } as any; });
  stage(<Agents />, { route: 'agents/connect' });
  fireEvent.click(await screen.findByRole('tab', { name: 'Another program' }));
  expect(document.querySelector('pre.code')!.textContent).toContain('<YOUR_KEY>');
  await press('New key');
  fireEvent.change(screen.getByLabelText(/^Name/), { target: { value: 'Backup' } });
  fireEvent.click(screen.getByRole('radio', { name: /^Look, change nothing/ }));
  await press('Create');
  await screen.findByText('kz_new', { selector: '.cn-a code' });
  expect(made).toEqual([{ name: 'Backup', scopes: ['read'], site: 'demo' }]);
  await press('Done');
  await screen.findByText(/You have not copied the key/);
  await press('Close');
  await waitFor(() => expect(screen.queryByText('The key “Backup” is ready')).toBe(null));
  expect(document.querySelector('pre.code')!.textContent).toContain('Bearer kz_new');
});

it('a key that cannot be made says why in the dialog', async () => {
  vi.spyOn(api, 'call').mockImplementation(async (name) => { if (name === 'auth.tokens.create') throw new ApiError({ code: 'network', message: 'Could not reach the server.' }); return { tokens: [] } as any; });
  stage(<Agents />, { route: 'agents' });
  await press('New key');
  fireEvent.change(screen.getByLabelText(/^Name/), { target: { value: 'Backup' } });
  await press('Create');
  expect((await screen.findByRole('alert')).closest('dialog')).toBeTruthy();
  expect(screen.getByDisplayValue('Backup')).toBeTruthy();
});

it('the technical log is read when somebody opens it, and finds what failed', async () => {
  const entry = (id: number, more: object) => ({ id, at: '2027-01-02T00:00:00Z', actor: 'Ann (per_1)', via: 'http', command: 'pages.update', args: { id: 'home' }, ok: true, error: null, ...more });
  const { sent } = stage(<Agents />, { route: 'agents', answers: { 'journal.list': { entries: [entry(1, {}), entry(2, { command: 'publish', ok: false, error: 'draft_changed' })] } } });
  const before = sent('journal.list').length;
  const box = (await screen.findByText('Technical log')).closest('details')!;
  await waitFor(() => expect(sent('journal.list').length).toBeGreaterThan(before - 1));
  expect(sent('journal.list').some((x) => x.limit === 500)).toBe(false);
  box.open = true;
  fireEvent(box, new Event('toggle'));
  await screen.findByText('pages.update');
  fireEvent.click(screen.getByLabelText('Failed only'));
  expect(screen.queryByText('pages.update')).toBe(null);
  expect(screen.getByText('publish').closest('tr')!.textContent).toContain('draft_changed');
});
