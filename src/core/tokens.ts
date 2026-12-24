// Design tokens → CSS variables (--kz-*), color presets, WCAG AA contrast checks.
import { COLOR_ROLES, FONT_SIZES, SPACES, type ColorRole, type Tokens } from './schema.js';
import { fontStack } from './fonts.js';
import { MOTION, motionVars } from './motion.js';
import type { SiteFonts } from './site-fonts.js';

type Colors = Record<ColorRole, string>;
const base = { success: '#15803d', warning: '#b45309', danger: '#b91c1c', 'primary-ink': '#ffffff', 'accent-ink': '#ffffff' };

export interface Preset { id: string; name: string; note: string; colors: Colors; fonts?: Tokens['fonts'] }
export const PRESETS: Preset[] = [
  { id: 'slate', name: 'Slate and orange', note: 'Services, technology — warm and trustworthy', colors: { ...base, primary: '#c2410c', accent: '#c2410c', ink: '#0f172a', 'ink-soft': '#334155', muted: '#475569', surface: '#ffffff', 'surface-alt': '#f4f6fa', 'surface-dark': '#0b1730', border: '#e2e8f0' } },
  { id: 'ocean', name: 'Ocean', note: 'Engineering, health, finance', colors: { ...base, primary: '#1d4ed8', accent: '#0e7490', ink: '#0f172a', 'ink-soft': '#334155', muted: '#475569', surface: '#ffffff', 'surface-alt': '#f1f5f9', 'surface-dark': '#0f1e3d', border: '#dbe3ee' } },
  { id: 'forest', name: 'Forest', note: 'Food, environment, wellness', colors: { ...base, primary: '#15803d', accent: '#a16207', ink: '#14231a', 'ink-soft': '#30433a', muted: '#4b5d53', surface: '#ffffff', 'surface-alt': '#f2f7f1', 'surface-dark': '#0f2417', border: '#dde7dd' } },
  { id: 'crimson', name: 'Crimson', note: 'Restaurants, beauty, events', colors: { ...base, primary: '#be123c', accent: '#1e3a8a', ink: '#1c1418', 'ink-soft': '#3f3238', muted: '#5c4d54', surface: '#ffffff', 'surface-alt': '#fbf4f5', 'surface-dark': '#2a0f17', border: '#eedde1' } },
  { id: 'luxe', name: 'Gold and ivory', note: 'Salons, spas, boutiques — light and refined', colors: { ...base, primary: '#8a6624', accent: '#c4953a', 'accent-ink': '#14100b', ink: '#14100b', 'ink-soft': '#3a3128', muted: '#5f5446', surface: '#ffffff', 'surface-alt': '#f8f2e9', 'surface-dark': '#14100b', border: '#eadfcd' },
    fonts: { heading: { family: 'playfair-display', weight: 600 }, body: { family: 'inter', weight: 400 }, accent: { family: 'great-vibes', weight: 400 } } },
  { id: 'heritage', name: 'Cream and indigo', note: 'Crafts, furniture, heritage brands', colors: { ...base, primary: '#1e4e79', accent: '#8a5a2b', ink: '#2b2620', 'ink-soft': '#40382e', muted: '#5b5145', surface: '#fbf8f3', 'surface-alt': '#f3ede3', 'surface-dark': '#1d2a36', border: '#e6dccb' } },
  { id: 'violet', name: 'Violet', note: 'Education, creative, software', colors: { ...base, primary: '#6d28d9', accent: '#be185d', ink: '#1a1530', 'ink-soft': '#3a3455', muted: '#57516e', surface: '#ffffff', 'surface-alt': '#f6f4fb', 'surface-dark': '#1e1533', border: '#e4dff1' } },
  { id: 'mono', name: 'Black and bronze', note: 'Premium, minimal', colors: { ...base, primary: '#18181b', accent: '#a16207', ink: '#18181b', 'ink-soft': '#3f3f46', muted: '#52525b', surface: '#ffffff', 'surface-alt': '#f5f5f4', 'surface-dark': '#18181b', border: '#e4e4e7' } },
];

export function defaultTokens(preset = 'slate'): Tokens {
  const p = PRESETS.find((x) => x.id === preset) ?? PRESETS[0]!;
  return {
    preset: p.id,
    colors: { ...p.colors },
    fonts: p.fonts ? structuredClone(p.fonts) : { heading: { family: 'inter', weight: 800 }, body: { family: 'inter', weight: 400 } },
    fontSize: { xs: [12.5, 13], s: [14, 15], m: [16, 16], l: [17, 19], xl: [19, 21], '2xl': [24, 32], '3xl': [29, 46], '4xl': [34, 60] },
    space: { '3xs': 4, '2xs': 8, xs: 12, s: 16, m: 24, l: 32, xl: 48, '2xl': 64, '3xl': 96 },
    radius: { none: 0, s: 6, m: 10, l: 14, pill: 999 },
    shape: { card: 'l', button: 'pill', input: 'm' },
    shadow: { s: '0 1px 2px rgba(15,23,42,.06)', m: '0 12px 32px rgba(15,23,42,.08)', l: '0 24px 60px rgba(15,23,42,.14)' },
    layout: { container: 1200, gutter: 24 },
    motion: { ...MOTION },
  };
}

// ---- color math ----
const rgb = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16)) as [number, number, number];
const toHexColor = (c: number[]) => '#' + c.map((v) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, '0')).join('');
const lum = (h: string) => {
  const [r, g, b] = rgb(h).map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
export function contrast(a: string, b: string): number {
  const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m) as [number, number];
  return (x + 0.05) / (y + 0.05);
}
export const mix = (a: string, b: string, t: number) => toHexColor(rgb(a).map((v, i) => v + (rgb(b)[i]! - v) * t));
/** A text color that passes AA on `bg`; moves toward `toward` first, flips direction when that cannot pass. */
export function readable(color: string, bg: string, toward: string, min = 4.5): string {
  if (contrast(color, bg) >= min) return color;
  const target = contrast(toward, bg) >= min ? toward : contrast('#000000', bg) >= contrast('#ffffff', bg) ? '#000000' : '#ffffff';
  for (let step = 1; step <= 100; step++) {
    const candidate = mix(color, target, step / 100);
    if (contrast(candidate, bg) >= min) return candidate;
  }
  return target;
}

export interface ContrastIssue { pair: string; ratio: number; min: number; fix: string; suggestion: { role: ColorRole; color: string } }

/** AA checks for the text/background pairs the platform actually paints. Brand colors used as text are auto-darkened (--kz-*-text). */
export function checkContrast(t: Tokens): ContrastIssue[] {
  const c = t.colors;
  const pairs: [ColorRole, ColorRole][] = [
    ['primary-ink', 'primary'], ['accent-ink', 'accent'], ['ink', 'surface'], ['ink', 'surface-alt'], ['ink-soft', 'surface'],
    ['muted', 'surface'], ['muted', 'surface-alt'], ['danger', 'surface'],
  ];
  const out: ContrastIssue[] = [];
  for (const [fg, bg] of pairs) {
    const r = contrast(c[fg], c[bg]);
    if (r < 4.5) {
      const toward = contrast('#000000', c[bg]) >= contrast('#ffffff', c[bg]) ? '#000000' : '#ffffff';
      const sug = readable(c[fg], c[bg], toward);
      out.push({ pair: `${fg} on ${bg}`, ratio: Math.round(r * 100) / 100, min: 4.5, fix: `Set colors.${fg} to "${sug}" to reach 4.5:1 for this pair.`, suggestion: { role: fg, color: sug } });
    }
  }
  const onDark = mix(c['surface-dark'], '#ffffff', 0.86);
  if (contrast(onDark, c['surface-dark']) < 4.5) out.push({ pair: 'text on surface-dark', ratio: Math.round(contrast(onDark, c['surface-dark']) * 100) / 100, min: 4.5, fix: 'Use a darker colors.surface-dark.', suggestion: { role: 'surface-dark', color: mix(c['surface-dark'], '#000000', 0.5) } });
  return out;
}

const r3 = (n: number) => String(Math.round(n * 1000) / 1000);
const fluid = ([a, b]: [number, number]) => {
  if (a === b) return `${a / 16}rem`;
  const slope = (b - a) / (1440 - 390);
  const y = a - slope * 390;
  return `clamp(${r3(a / 16)}rem,${r3(y / 16)}rem + ${r3(slope * 100)}vw,${r3(b / 16)}rem)`;
};

/** `:root{--kz-…}` from tokens. Change a token and the whole site follows. */
export function tokensCss(t: Tokens, fonts?: SiteFonts): string {
  const c = t.colors;
  const v: string[] = [];
  for (const r of COLOR_ROLES) v.push(`--kz-${r}:${c[r]}`);
  const steps: [number, string, number][] = [[50, 'white', 6], [100, 'white', 12], [200, 'white', 25], [300, 'white', 45], [600, 'black', 88], [700, 'black', 75], [800, 'black', 60]];
  for (const name of ['primary', 'accent'] as const) {
    for (const [n, to, pctv] of steps) v.push(`--kz-${name}-${n}:color-mix(in srgb,var(--kz-${name}) ${pctv}%,${to})`);
  }
  // Brand colors used as text on light and dark backgrounds: adjusted to stay readable.
  v.push(`--kz-primary-text:${readable(c.primary, c.surface, c.ink)}`);
  v.push(`--kz-accent-text:${readable(c.accent, c['surface-alt'], c.ink)}`);
  v.push(`--kz-accent-on-dark:${readable(c.accent, c['surface-dark'], '#ffffff')}`);
  v.push('--kz-accent-soft:color-mix(in srgb,var(--kz-accent) 12%,var(--kz-surface))');
  v.push('--kz-on-dark:color-mix(in srgb,white 86%,var(--kz-surface-dark))');
  v.push('--kz-on-dark-muted:color-mix(in srgb,white 66%,var(--kz-surface-dark))');
  v.push('--kz-line-dark:color-mix(in srgb,white 14%,var(--kz-surface-dark))');
  v.push(`--kz-ff-heading:${fontStack(t.fonts.heading.family, fonts)}`);
  v.push(`--kz-ff-body:${fontStack(t.fonts.body.family, fonts)}`);
  v.push(`--kz-ff-accent:${fontStack((t.fonts.accent ?? t.fonts.heading).family, fonts)}`);
  v.push(`--kz-fw-heading:${t.fonts.heading.weight ?? 700}`);
  v.push(`--kz-fw-body:${t.fonts.body.weight ?? 400}`);
  const nums = (t.fonts as { numerals?: string }).numerals;
  if (nums && nums !== 'auto') v.push(`--kz-nums:${nums === 'oldstyle' ? 'oldstyle-nums proportional-nums' : nums === 'tabular' ? 'lining-nums tabular-nums' : 'lining-nums'}`);
  for (const k of FONT_SIZES) v.push(`--kz-fs-${k}:${fluid(t.fontSize[k])}`);
  for (const k of SPACES) v.push(`--kz-sp-${k}:${t.space[k] / 16}rem`);
  for (const [k, n] of Object.entries(t.radius)) v.push(`--kz-r-${k}:${n}px`);
  v.push(`--kz-r-card:var(--kz-r-${t.shape.card})`, `--kz-r-btn:var(--kz-r-${t.shape.button})`, `--kz-r-input:var(--kz-r-${t.shape.input})`);
  for (const [k, s] of Object.entries(t.shadow)) v.push(`--kz-sh-${k}:${s}`);
  v.push(`--kz-container:${t.layout.container}px`, `--kz-gutter:${t.layout.gutter}px`);
  v.push(...motionVars(t.motion));
  v.push('--kz-fg:var(--kz-ink)', '--kz-fg-soft:var(--kz-ink-soft)', '--kz-fg-muted:var(--kz-muted)', '--kz-line:var(--kz-border)', '--kz-hl:var(--kz-accent-text)', '--kz-ground:var(--kz-surface)');
  return `:root{${v.join(';')}}`;
}
