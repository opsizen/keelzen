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
import { contrastOn } from '../src/lib/plate';
import { contrastRatio, hexToRgb } from '../src/screens/shared';
import { Btn, ConfirmProvider, useConfirm } from '../src/ui/kit';
import { HUES } from '../src/ui/parts';

const file = (rel: string) => fs.readFileSync(path.join(import.meta.dirname, '..', rel), 'utf8');
const css = ['tokens', 'parts', 'shell'].map((x) => file(`src/styles/${x}.css`)).join('\n');

afterEach(() => { cleanup(); vi.unstubAllGlobals(); tokenStore.clear(); localStorage.clear(); location.hash = ''; });

describe.each([['en', en], ['vi', viTexts]] as const)('the brand in the admin (%s)', (lang, texts) => {
  beforeEach(() => saveLang(lang));
  const wears = () => {
    expect(document.querySelector('.foot .logo')!.getAttribute('src')).toBe('/admin/icon.svg');
    expect(document.querySelector('footer.foot')!.textContent).toMatch(new RegExp(`^Keelzen( [\\d.]+)? · ${texts['shell.madeBy'].replace('{name}', 'Opsizen')}$`));
    expect(screen.getByRole('link', { name: 'Opsizen' }).getAttribute('href')).toBe('https://opsizen.com');
  };
  it('on the sign-in page', async () => {
    render(<App />);
    expect((await screen.findByRole('button', { name: texts['auth.signIn'] })).className).toBe('btn pri');
    wears();
  });
  it('at the foot of the menu', async () => {
    vi.stubGlobal('fetch', async (url: string) => Response.json(url === '/api/commands'
      ? { commands: ['site.list', 'site.create'].map((name) => ({ name, title: '', scope: 'admin', write: false })) }
      : { ok: true, data: url.endsWith('whoami') ? { id: 't', name: 'admin', scopes: ['admin'], site: null } : { sites: [] } }));
    tokenStore.set('kz_x', false);
    render(<App />);
    expect((await screen.findAllByRole('button', { name: texts['sites.new'] }))[0]!.className).toBe('btn pri');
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
  const white = '#ffffff';
  /** The variables of a scheme. The dark one changes some of those of the light one. */
  const vars = (block: string) => Object.fromEntries([...block.matchAll(/--([a-z0-9-]+):(#[0-9a-f]{3,6})\b/g)].map((m) => [m[1]!, m[2]!.length === 4 ? m[2]!.replace(/[0-9a-f]/g, '$&$&') : m[2]!]));
  const [day, night] = [...css.matchAll(/:root(?:\[data-theme=dark\])?\{([^}]*)\}/g)].map((m) => m[1]!) as [string, string];
  const light = vars(day), dark = vars(night);
  it('are those of the brand; the red of the mark is only in the mark', () => {
    expect(light).toMatchObject({ keel: '#c23c20', hull: '#0b1e2d', ink: '#0b1e2d', 'on-hull': '#f7f4ee' });
    expect(css.toLowerCase()).not.toContain('#d9482b');
  });
  it('paper is never the ground of a table', () => {
    expect(css).toContain('.tbl th{');
    for (const [, rule] of css.matchAll(/\.tbl[^{}]*\{([^}]*)\}/g)) expect(rule).not.toContain('--bg');
    for (const ground of ['surface', 'surface-2']) expect(light[ground]).not.toBe('#f7f4ee');
  });
  it('behind a picture that light comes through are two greys: a white and a black logo read on both, and one that does not gets a plate that it reads on', () => {
    const greys = [...new Set(/--clear:([^;]+);/.exec(css)![1]!.match(/#[0-9a-f]{6}/g))];
    expect(greys).toHaveLength(2);
    for (const grey of greys) for (const logo of [white, '#000000']) expect(contrastRatio(logo, grey), `${logo} on ${grey}`).toBeGreaterThan(2.6);
    expect(contrastRatio(greys[0]!, greys[1]!)).toBeGreaterThan(2);
    /** A logo in which light comes through half of the picture. */
    const logo = (...tones: string[]) => tones.flatMap((x) => [...hexToRgb(x)!, 255, 0, 0, 0, 0]), on = (picture: number[], ...ground: string[]) => contrastOn(picture, ground.map((x) => hexToRgb(x)!))!;
    const plates = ['on-hull', 'hull-2'].map((x) => { expect(dark[x] ?? light[x]).toBe(light[x]); return light[x]!; });
    for (const [tone, reads] of [[white, true], ['#000000', true], ['#c23c20', false], ['#2f8f83', false]] as const) expect(on(logo(tone), ...greys) >= 3, tone).toBe(reads);
    for (let i = 0; i < 256; i++) { const tone = `#${i.toString(16).padStart(2, '0').repeat(3)}`; expect(Math.max(...plates.map((x) => on(logo(tone), x))), tone).toBeGreaterThan(3); }
    // What most of the picture has counts, and one that covers its ground needs none.
    expect([on(logo('#000000', '#000000', '#c23c20'), ...greys) >= 3, on(logo('#000000', '#c23c20', '#c23c20'), ...greys) >= 3, on([...hexToRgb('#c23c20')!, 255], ...greys)]).toEqual([true, false, undefined]);
    for (const [name, rule] of [['src/styles/parts.css', /\.diff img\{[^}]*var\(--clear\)/], ['src/ui/Pictures.css', /img\.clear\{[^}]*var\(--ground,var\(--clear\)\)/], ['src/screens/Media.css', /\.file-v img\{[^}]*var\(--clear\)/]] as const) expect(file(name)).toMatch(rule);
  });
  it.each([['light', light], ['dark', { ...light, ...dark }]])('small text has a contrast of 4.5:1 or better (%s)', (_, c) => {
    const pairs = [
      ['on-keel', 'keel'], ['on-keel', 'keel-2'], ['keel-t', 'keel-soft'], ['on-signal', 'signal'],
      ...['hull', 'hull-2'].flatMap((ground) => [['on-hull', ground], ['on-hull-2', ground]]),
      ...['ink', 'ink-2', 'muted'].flatMap((text) => ['bg', 'surface', 'surface-2'].map((ground) => [text, ground])),
      ...['ok', 'warn', 'bad', 'info'].flatMap((state) => [[state, `${state}-soft`], [state, 'surface']]),
      ['surface', 'bad'], ['surface', 'ink'], ['info', 'bg'],
    ] as [string, string][];
    expect(pairs.map(([text, ground]) => ({ text, ground, ratio: contrastRatio(c[text] ?? white, c[ground]!) })).filter((x) => !(x.ratio >= 4.5))).toEqual([]);
  });
});

describe('the colours of a kind of content and of a person', () => {
  /** The light of a colour that is written as lightness, strength and hue, as the contrast counts it. */
  const light = ([l, c]: [number, number], hue: number) => {
    const a = c * Math.cos((hue * Math.PI) / 180), b = c * Math.sin((hue * Math.PI) / 180);
    const [L, M, S] = [l + 0.3963377774 * a + 0.2158037573 * b, l - 0.1055613458 * a - 0.0638541728 * b, l - 0.0894841775 * a - 1.291485548 * b].map((x) => x ** 3) as [number, number, number];
    const rgb = [4.0767416621 * L - 3.3077115913 * M + 0.2309699292 * S, -1.2684380046 * L + 2.6097574011 * M - 0.3413193965 * S, -0.0041960863 * L - 0.7034186147 * M + 1.707614701 * S].map((x) => Math.min(1, Math.max(0, x)));
    return 0.2126 * rgb[0]! + 0.7152 * rgb[1]! + 0.0722 * rgb[2]!;
  };
  const ratio = (x: number, y: number) => (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
  const themes = [...css.matchAll(/:root(?:\[data-theme=dark\])?\{([^}]*--k:[^}]*)\}/g)].map((m) => (name: string): [number, number] => { const [, l, c] = new RegExp(`--${name}:(\\d+)% (\\.\\d+)`).exec(m[1]!)!; return [Number(l) / 100, Number(c)]; });
  it.each([['light', 0], ['dark', 1]] as const)('have a contrast of 4.5:1 or better (%s)', (_, i) => {
    const of = themes[i]!;
    const kinds = [...css.matchAll(/\.k-\w+\{--h:(\d+)\}/g)].map((m) => Number(m[1]));
    expect(kinds.length).toBeGreaterThan(3);
    expect(kinds.filter((h) => ratio(light(of('k'), h), light(of('k-2'), h)) < 4.5)).toEqual([]);
    expect(HUES.filter((h) => ratio(1, light(of('k-3'), h)) < 4.5)).toEqual([]);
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
    expect(await ask(true)).toEqual({ title: 'Delete', sign: true, kind: 'btn bad' });
  });
  it('every danger button has a sign and an outline, and is not filled like the main button', () => {
    render(<><Btn kind="bad">Revoke</Btn><Btn kind="bad" icon="trash">Delete</Btn></>);
    for (const b of screen.getAllByRole('button')) expect(b.querySelector('svg')).toBeTruthy();
    const rule = /\.btn\.bad\{([^}]*)\}/.exec(css)![1]!;
    expect(rule).toContain('border:2px solid var(--bad)');
    expect(rule).not.toContain('background');
  });
});
