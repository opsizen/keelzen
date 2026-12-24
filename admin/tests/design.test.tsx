// The Design screen: every change shows before it is sent, only what changed is sent, and faults come with their repair.
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { ApiError } from '../src/lib/api';
import { makeSession, SessionCtx, SiteCtx, type SiteState } from '../src/lib/session';
import Design from '../src/screens/Design';
import { ConfirmProvider, ToastProvider } from '../src/ui/kit';
import { fontCatalog } from '../../src/core/fonts';
import { defaultTokens, PRESETS } from '../../src/core/tokens';

afterEach(cleanup);
const plain = (x: unknown) => JSON.parse(JSON.stringify(x));
const merge = (a: any, p: any): any => (p && typeof p === 'object' && !Array.isArray(p) ? Object.fromEntries(Object.entries({ ...(a ?? {}), ...Object.fromEntries(Object.entries(p).map(([k, v]) => [k, merge(a?.[k], v)])) }).filter(([, v]) => v !== null)) : p);

function open({ can = ['tokens.update', 'theme.setCss'], refuse = undefined as ApiError | undefined, html = '<!doctype html><html lang="en"><head></head><body></body></html>' } = {}) {
  const server = { tokens: plain(defaultTokens('luxe')), css: '.a{color:red}', refuse, html };
  const sent: [string, any][] = [];
  const call = async (name: string, input: any = {}): Promise<any> => {
    switch (name) {
      case 'tokens.get': return plain({ tokens: server.tokens });
      case 'theme.getCss': return { css: server.css };
      case 'tokens.presets': return { presets: plain(PRESETS) };
      case 'fonts.list': return { fonts: plain(fontCatalog()) };
      case 'components.list': return { components: [{ name: 'service-card', description: 'Card for services', bytes: 420 }] };
      case 'pages.list': return { pages: [{ path: '/', title: 'Home', locale: 'en', group: 'h' }, { path: '/about', title: 'About us', locale: 'en', group: 'a' }] };
      case 'revisions.list': return { revisions: [{ actor: 'Claude (tok_1)', at: '2026-12-01T10:00:00Z', entityId: 'x' }] };
      case 'preview.render': return { html: server.html };
      case 'tokens.update': sent.push([name, plain(input)]); if (server.refuse) throw server.refuse; server.tokens = merge(server.tokens, plain(input.patch)); return plain({ tokens: server.tokens });
      case 'theme.setCss': sent.push([name, plain(input)]); if (server.refuse) throw server.refuse; server.css = input.css; return { warnings: ['.b is not used.'] };
      default: return {};
    }
  };
  const site = { slug: 'demo', locale: 'en', reload: () => {}, call, info: { slug: 'demo', settings: { name: 'Demo', locales: ['en'], defaultLocale: 'en' }, domains: [], published: 1 } } as unknown as SiteState;
  const session = makeSession({ id: 't', name: 'n', scopes: ['design'], site: 'demo' }, can.map((name) => ({ name, title: '', scope: 'design' as const, write: true })), () => {});
  render(<ToastProvider><ConfirmProvider><SessionCtx.Provider value={session}><SiteCtx.Provider value={site}><Design /></SiteCtx.Provider></SessionCtx.Provider></ConfirmProvider></ToastProvider>);
  return { sent, server };
}
const code = (name: string) => screen.getByLabelText(`${name}: color code`) as HTMLInputElement;
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const tab = (name: RegExp) => fireEvent.click(screen.getByRole('tab', { name }));

describe('colors', () => {
  it('sends only the color that changed, after Save', async () => {
    const { sent } = open();
    await screen.findByText('Texts read well in these colors. Check texts over a picture yourself.');
    fireEvent.change(code('Main color'), { target: { value: '#7a5a20' } });
    expect(sent).toEqual([]);
    press('Save');
    await waitFor(() => expect(sent).toEqual([['tokens.update', { patch: { colors: { primary: '#7a5a20' } } }]]));
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Save' })).toBe(null));
  });

  it('says in words what is hard to read, and repairs it', async () => {
    open();
    await screen.findByText('Texts read well in these colors. Check texts over a picture yourself.');
    fireEvent.change(code('Small notes'), { target: { value: '#c0b8a8' } });
    expect(screen.getByText('“Small notes” is hard to read on “Page”.')).toBeTruthy();
    expect(screen.getByText('“Small notes” is hard to read on “Tinted sections”.')).toBeTruthy();
    press('Make all of them readable');
    expect(screen.getByText('Texts read well in these colors. Check texts over a picture yourself.')).toBeTruthy();
    press('Undo');
    expect(code('Small notes').value).toBe('#c0b8a8');
    press('Undo');
    expect([code('Small notes').value, screen.queryByRole('button', { name: 'Save' })]).toEqual([PRESETS.find((p) => p.id === 'luxe')!.colors.muted, null]);
  });

  it('a ready-made set shows at once and is one step back; it brings its name and its fonts', async () => {
    const { sent } = open();
    press((await screen.findByRole('button', { name: 'Forest' })).textContent!);
    expect(screen.getByRole('button', { name: 'Forest' }).getAttribute('aria-pressed')).toBe('true');
    press('Undo');
    expect(screen.getByRole('button', { name: 'Gold and ivory' }).getAttribute('aria-pressed')).toBe('true');
    press('Redo');
    fireEvent.keyDown(window, { key: 's', ctrlKey: true });
    await waitFor(() => expect(sent[0]![1].patch).toMatchObject({ preset: 'forest', colors: { primary: '#15803d' } }));
    expect(sent[0]![1].patch.fonts).toBeUndefined();
  });

  it('a color that is none stands at its field and is not sent', async () => {
    const { sent } = open();
    await screen.findByText('Texts read well in these colors. Check texts over a picture yourself.');
    fireEvent.change(code('Main color'), { target: { value: 'gold' } });
    press('Save');
    expect(screen.getByText('A color looks like #8a6624.')).toBeTruthy();
    expect(sent).toEqual([]);
  });
});

describe('fonts, corners, spacing', () => {
  it('chooses fonts, also none for the decoration', async () => {
    const { sent } = open();
    await screen.findByText('Texts read well in these colors. Check texts over a picture yourself.');
    tab(/Fonts/);
    fireEvent.click(within(screen.getByRole('radiogroup', { name: 'Headings' })).getByRole('radio', { name: 'Montserrat' }));
    fireEvent.click(within(screen.getByRole('radiogroup', { name: 'Decoration', hidden: true })).getByRole('radio', { name: 'None', hidden: true }));
    press('Save');
    await waitFor(() => expect(sent[0]?.[1].patch).toEqual({ fonts: { heading: { family: 'montserrat' }, accent: null } }));
  });

  it('corners, spacing and the exact numbers', async () => {
    const { sent } = open();
    await screen.findByText('Texts read well in these colors. Check texts over a picture yourself.');
    tab(/Spacing/);
    fireEvent.click(within(screen.getByRole('radiogroup', { name: 'Corners of buttons' })).getByRole('radio', { name: 'Square' }));
    expect(screen.getByRole('button', { name: 'Normal' }).getAttribute('aria-pressed')).toBe('true');
    press('Airy');
    fireEvent.change(screen.getByLabelText('Duration (ms)'), { target: { value: '300' } });
    fireEvent.change(within(screen.getByRole('group', { name: 'Corners in pixels', hidden: true })).getByLabelText('m'), { target: { value: '12' } });
    press('Save');
    await waitFor(() => expect(sent[0]?.[1].patch).toMatchObject({ shape: { button: 'none' }, motion: { duration: 300 }, radius: { m: 12 }, space: { m: 32, '3xl': 130 } }));
  });
});

describe('safety', () => {
  it('asks before it saves over the same color of somebody else, and not over another one', async () => {
    const { sent, server } = open();
    await screen.findByText('Texts read well in these colors. Check texts over a picture yourself.');
    server.tokens.colors.border = '#dddddd';
    fireEvent.change(code('Main color'), { target: { value: '#7a5a20' } });
    press('Save');
    await waitFor(() => expect(sent).toHaveLength(1));
    await waitFor(() => expect(code('Lines').value).toBe('#dddddd'));
    server.tokens.colors.primary = '#111111';
    fireEvent.change(code('Main color'), { target: { value: '#6a4a10' } });
    press('Save');
    fireEvent.click(within((await screen.findByText(/^Claude changed this on /)).closest('dialog')!).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByText(/^Claude changed this on /)).toBe(null));
    expect(sent).toHaveLength(1);
    press('Discard');
    await waitFor(() => expect(code('Main color').value).toBe('#111111'));
  });

  it('the stylesheet is saved with its warnings, and an error stands at it', async () => {
    const { sent, server } = open();
    fireEvent.click(await screen.findByText('For people who know CSS'));
    const css = await screen.findByLabelText(/^Stylesheet of the site/) as HTMLTextAreaElement;
    expect(screen.getByText('service-card')).toBeTruthy();
    fireEvent.change(css, { target: { value: '.b{color:blue}' } });
    server.refuse = new ApiError({ code: 'unsafe_css', message: 'The stylesheet has an @import.', field: 'css' });
    press('Save');
    await waitFor(() => expect(css.closest('.field')!.querySelector('.err')?.textContent).toMatch(/^The stylesheet loads something from outside/));
    server.refuse = undefined;
    press('Save');
    expect((await screen.findByText('.b is not used.')).closest('details')!.open).toBe(false);
    expect(sent.at(-1)).toEqual(['theme.setCss', { css: '.b{color:blue}' }]);
  });

  it('a page that cannot be shown says so in words, and comes with another try', async () => {
    const { server } = open({ html: '' });
    const says = await screen.findByRole('alert');
    expect(says.textContent).toContain('The page cannot be shown here right now.');
    server.html = '<!doctype html><html lang="en"><head></head><body></body></html>';
    fireEvent.click(within(says).getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(screen.queryByRole('alert')).toBe(null));
  });

  it('somebody who may not change the look sees it and changes nothing', async () => {
    open({ can: [] });
    await screen.findByText('Texts read well in these colors. Check texts over a picture yourself.');
    fireEvent.click(screen.getByText('For people who know CSS'));
    await screen.findByLabelText(/^Stylesheet of the site/);
    expect([code('Main color').closest('fieldset')!.disabled, (screen.getByLabelText(/^Stylesheet of the site/) as HTMLTextAreaElement).readOnly]).toEqual([true, true]);
  });
});
