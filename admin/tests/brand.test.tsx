// What the admin wears: the icon, its colours with readable text, the footer, and questions that differ without their colour.
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { App } from '../src/App';
import en from '../src/i18n/en.json';
import viTexts from '../src/i18n/vi.json';
import { saveLang } from '../src/i18n';
import { tokenStore } from '../src/lib/api';
import { contrastRatio } from '../src/screens/shared';
import { Btn, ConfirmProvider, useConfirm } from '../src/ui/kit';

const file = (rel: string) => fs.readFileSync(path.join(import.meta.dirname, '..', rel), 'utf8');
const css = file('src/styles.css');

afterEach(() => { cleanup(); vi.unstubAllGlobals(); tokenStore.clear(); localStorage.clear(); location.hash = ''; });

describe.each([['en', en], ['vi', viTexts]] as const)('the brand in the admin (%s)', (lang, texts) => {
  beforeEach(() => saveLang(lang));
  const wears = () => {
    expect(document.querySelector('.brand .logo')!.getAttribute('src')).toBe('/admin/icon.svg');
    expect(document.querySelector('footer.foot')!.textContent).toBe('Keelzen · made by Opsizen');
    expect(screen.getByRole('link', { name: 'Opsizen' }).getAttribute('href')).toBe('https://opsizen.com');
  };
  it('on the sign-in page', async () => {
    render(<App />);
    expect((await screen.findByRole('button', { name: texts['auth.signIn'] })).className).toBe('btn pri');
    wears();
  });
  it('in the top bar, which names it also where only the icon has room', async () => {
    vi.stubGlobal('fetch', async (url: string) => Response.json(url === '/api/commands'
      ? { commands: ['site.list', 'site.create'].map((name) => ({ name, title: '', scope: 'admin', write: false })) }
      : { ok: true, data: url.endsWith('whoami') ? { id: 't', name: 'admin', scopes: ['admin'], site: null } : { sites: [] } }));
    tokenStore.set('kz_x', false);
    render(<App />);
    expect((await screen.findAllByRole('button', { name: texts['sites.new'] }))[0]!.className).toBe('btn pri');
    expect(screen.getByRole('link', { name: 'Keelzen' }).className).toBe('brand');
    wears();
  });
});

describe('the icon', () => {
  it('is the favicon too', () => {
    expect(file('index.html')).toContain('<link rel="icon" href="/admin/icon.svg" type="image/svg+xml">');
    expect(file('public/icon.svg')).toContain('fill="#D9482B"');
  });
});

describe('colours', () => {
  /** The variables of a scheme. The dark one changes some of those of the light one. */
  const vars = (block: string) => Object.fromEntries([...block.matchAll(/--([a-z0-9-]+):(#[0-9a-f]{3,6})\b/g)].map((m) => [m[1]!, m[2]!.length === 4 ? m[2]!.replace(/[0-9a-f]/g, '$&$&') : m[2]!]));
  const [light, dark] = [...css.matchAll(/:root\{([^}]*)\}/g)].map((m) => vars(m[1]!)) as [Record<string, string>, Record<string, string>];
  it('are those of the brand; the red of the mark is only in the mark', () => {
    expect(light).toMatchObject({ brand: '#c23c20', active: '#c23c20', ink: '#0b1e2d', 'brand-ink': '#f7f4ee' });
    expect(css.toLowerCase()).not.toContain('#d9482b');
  });
  it('paper is never the ground of a table', () => {
    expect(css).toContain('.tbl th{');
    for (const [, rule] of css.matchAll(/\.tbl[^{}]*\{([^}]*)\}/g)) expect(rule).not.toContain('--brand-soft');
    for (const ground of ['surface', 'surface-2']) expect(light[ground]).not.toBe('#f7f4ee');
  });
  it.each([['light', light], ['dark', { ...light, ...dark }]])('small text has a contrast of 4.5:1 or better (%s)', (_, c) => {
    const pairs = [
      ['brand-ink', 'brand'], ['brand-ink', 'brand-2'], ['active', 'brand-soft'], ['active', 'surface'],
      ...['ink', 'ink-2', 'muted'].flatMap((text) => ['bg', 'surface', 'surface-2', 'brand-soft'].map((ground) => [text, ground])),
      ...['ok', 'warn', 'bad', 'info'].flatMap((state) => [[state, `${state}-soft`], [state, 'surface']]),
      ['surface', 'bad'], ['surface', 'ink'], ['info', 'bg'],
    ] as [string, string][];
    expect(pairs.map(([text, ground]) => ({ text, ground, ratio: contrastRatio(c[text]!, c[ground]!) })).filter((x) => !(x.ratio >= 4.5))).toEqual([]);
  });
});

describe('without seeing colours', () => {
  const Ask = ({ danger }: { danger?: boolean }) => { const confirm = useConfirm(); return <button type="button" onClick={() => void confirm('The page "Prices"?', { danger, ok: 'Delete' })}>Ask</button>; };
  const ask = async (danger: boolean) => {
    render(<ConfirmProvider><Ask danger={danger} /></ConfirmProvider>);
    fireEvent.click(screen.getByText('Ask'));
    const button = await waitFor(() => screen.getByRole('button', { name: 'Delete' }));
    const seen = { title: screen.getByRole('heading').textContent, sign: !!button.querySelector('svg'), kind: button.className };
    cleanup();
    return seen;
  };
  it('a delete question differs from an ordinary one: its title names what happens, its button has a sign and an outline', async () => {
    expect(await ask(false)).toEqual({ title: 'Please confirm', sign: false, kind: 'btn pri' });
    expect(await ask(true)).toEqual({ title: 'Delete?', sign: true, kind: 'btn bad' });
  });
  it('every danger button has a sign and an outline, and is not filled like the main button', () => {
    render(<><Btn kind="bad">Revoke</Btn><Btn kind="bad" icon="trash">Delete</Btn></>);
    for (const b of screen.getAllByRole('button')) expect(b.querySelector('svg')).toBeTruthy();
    const rule = /\.btn\.bad\{([^}]*)\}/.exec(css)![1]!;
    expect(rule).toContain('border:2px solid var(--bad)');
    expect(rule).not.toContain('background');
  });
});
