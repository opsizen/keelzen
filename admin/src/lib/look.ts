// The design of a site in the browser: the custom properties that its tokens make, so that a picture of the page follows every change at once,
// and which texts are hard to read, with a colour that repairs them. The server has the same in core/tokens.ts, which brings the whole schema
// along; tests/look.test.ts holds the two together. No markup here.
import { MOTION, motionVars } from '../../../src/core/motion';
import { contrastRatio, hexToRgb } from '../screens/shared';

export type Shape = 'none' | 's' | 'm' | 'l' | 'pill';
export const SHAPES: Shape[] = ['none', 's', 'm', 'l', 'pill'];
export const FONT_ROLES = ['heading', 'body', 'accent'] as const;
export type FontRole = (typeof FONT_ROLES)[number];
export interface FontRef { family: string; weight?: number; weights?: number[] }
export interface Tokens {
  preset?: string;
  colors: Record<string, string>;
  fonts: { heading: FontRef; body: FontRef; accent?: FontRef; [k: string]: unknown };
  space: Record<string, number>;
  radius: Record<Shape, number>;
  shape: Record<'card' | 'button' | 'input', Shape>;
  motion?: Partial<typeof MOTION>;
  [k: string]: unknown;
}
/** A family to choose from. `site`: it belongs to the site, with its own files. */
export interface Font { id: string; family: string; category: string; weights: number[]; site?: boolean; license?: string; files?: { file: string; weight: number | [number, number]; style: string; bytes: number; unicodeRange?: string }[] }

// ---- colours ----
const toHex = (c: number[]) => '#' + c.map((v) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, '0')).join('');
const rgb = (hex: string) => hexToRgb(hex) ?? [0, 0, 0];
export const mix = (a: string, b: string, by: number) => toHex(rgb(a).map((v, i) => v + (rgb(b)[i]! - v) * by));
const best = (ground: string) => (exact('#000000', ground) >= exact('#ffffff', ground) ? '#000000' : '#ffffff');
/** Not rounded: 4.499 is too little. */
function exact(a: string, b: string): number {
  const lum = (hex: string) => { const [r, g, l] = rgb(hex).map((v) => { const s = v / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; }) as [number, number, number]; return 0.2126 * r + 0.7152 * g + 0.0722 * l; };
  const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m) as [number, number];
  return (x + 0.05) / (y + 0.05);
}
/** `color` when it reads on `ground`, else the nearest one on the way to `toward` that does. */
export function readable(color: string, ground: string, toward: string): string {
  if (exact(color, ground) >= 4.5) return color;
  const to = exact(toward, ground) >= 4.5 ? toward : best(ground);
  for (let i = 1; i <= 100; i++) { const c = mix(color, to, i / 100); if (exact(c, ground) >= 4.5) return c; }
  return to;
}
/** `role`: the colour to change, `to`: what to. `text` is "white" for what the platform writes on the dark ground. */
export interface Fault { text: string; ground: string; ratio: number; role: string; to: string }
/** The texts that a site writes, and what they stand on. */
export const PAIRS: [string, string][] = [['primary-ink', 'primary'], ['accent-ink', 'accent'], ['ink', 'surface'], ['ink', 'surface-alt'], ['ink-soft', 'surface'], ['muted', 'surface'], ['muted', 'surface-alt'], ['danger', 'surface']];
export const isColour = (v: string | undefined) => /^#[0-9a-f]{6}$/i.test(v ?? '');
export const faultsOf = (c: Record<string, string>): Fault[] => PAIRS.flatMap(([text, ground]) => {
  const [a, b] = [c[text], c[ground]];
  return !isColour(a) || !isColour(b) || exact(a!, b!) >= 4.5 ? [] : [{ text, ground, ratio: contrastRatio(a!, b!), role: text, to: readable(a!, b!, best(b!)) }];
}).concat(onDark(c));
function onDark(c: Record<string, string>): Fault[] {
  const ground = c['surface-dark'];
  if (!isColour(ground)) return [];
  const white = mix(ground!, '#ffffff', 0.86);
  return exact(white, ground!) >= 4.5 ? [] : [{ text: 'white', ground: 'surface-dark', ratio: contrastRatio(white, ground!), role: 'surface-dark', to: mix(ground!, '#000000', 0.5) }];
}
/** The colours with every fault repaired. One repair can bring another fault, so it goes on until none is left. */
export function repaired(colors: Record<string, string>): Record<string, string> {
  let c = colors;
  for (let i = 0; i < 12; i++) { const [f] = faultsOf(c); if (!f) break; c = { ...c, [f.role]: f.to }; }
  return c;
}

// ---- spacing ----
/** The spaces of a new site, in pixels; the airy and the tight look are these by a factor. */
export const SPACE: Record<string, number> = { '3xs': 4, '2xs': 8, xs: 12, s: 16, m: 24, l: 32, xl: 48, '2xl': 64, '3xl': 96 };
export const AIR = { tight: 0.75, normal: 1, airy: 1.35 } as const;
export const spaceOf = (air: keyof typeof AIR) => Object.fromEntries(Object.entries(SPACE).map(([k, v]) => [k, Math.round(v * AIR[air])]));

// ---- the stylesheet ----
const stack = (f: Font | undefined) => {
  const last = f?.category === 'handwriting' ? 'cursive' : f && ['serif', 'display'].includes(f.category) ? 'Georgia,"Times New Roman",serif' : 'system-ui,-apple-system,"Segoe UI",Roboto,sans-serif';
  return f ? `"${f.family}",${last}` : last;
};
/** Every custom property that the screen can change. */
export function lookVars(t: Tokens): string[] {
  const c = t.colors;
  return [
    ...Object.entries(c).map(([k, v]) => `--kz-${k}:${v}`),
    `--kz-primary-text:${readable(c.primary!, c.surface!, c.ink!)}`, `--kz-accent-text:${readable(c.accent!, c['surface-alt']!, c.ink!)}`, `--kz-accent-on-dark:${readable(c.accent!, c['surface-dark']!, '#ffffff')}`,
    `--kz-fw-heading:${t.fonts.heading.weight ?? 700}`, `--kz-fw-body:${t.fonts.body.weight ?? 400}`,
    ...Object.entries(t.space).map(([k, v]) => `--kz-sp-${k}:${v / 16}rem`),
    ...Object.entries(t.radius).map(([k, v]) => `--kz-r-${k}:${v}px`),
    `--kz-r-card:var(--kz-r-${t.shape.card})`, `--kz-r-btn:var(--kz-r-${t.shape.button})`, `--kz-r-input:var(--kz-r-${t.shape.input})`,
    ...motionVars(t.motion),
  ];
}
export const near = (all: number[], w: number) => all.reduce((a, b) => (Math.abs(b - w) < Math.abs(a - w) ? b : a), all[0] ?? 400);
/** The look as a stylesheet: what `t` says, with the files of the built-in fonts. Files of the site come with `facesOf`. */
export function lookCss(t: Tokens, fonts: Font[]): string {
  const of = (role: FontRole) => t.fonts[role] ?? t.fonts.heading;
  const faces = FONT_ROLES.flatMap((role) => {
    const f = fonts.find((x) => x.id === of(role).family);
    return !f || f.site ? [] : [...new Set([of(role).weight ?? (role === 'body' ? 400 : 700), ...(role === 'body' ? [700] : [])].map((w) => near(f.weights, w)))].map((w) => `@font-face{font-family:"${f.family}";font-weight:${w};src:url(/_kz/fonts/${f.id}-latin-${w}-normal.woff2) format("woff2")}`);
  });
  const family = FONT_ROLES.map((role) => `--kz-ff-${role}:${stack(fonts.find((x) => x.id === of(role).family))}`);
  return `${[...new Set(faces)].join('')}:root{${[...lookVars(t), ...family].join(';')}}`;
}

/** A file of a font that belongs to the site. */
export interface Face { family: string; src: string; weight: string; style: string; range?: string }
export const facesOf = (f: Font): Face[] => (f.files ?? []).map((x) => ({ family: f.family, src: `/_kz/site/${f.id}.${x.file}.woff2`, weight: String(typeof x.weight === 'number' ? x.weight : x.weight.join(' ')), style: x.style, range: x.unicodeRange }));

/** What `now` says differently than `was`, as a merge patch; a part that is gone is null. */
export function patchOfLook(now: unknown, was: unknown): unknown {
  const plain = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
  if (!plain(now) || !plain(was)) return now;
  const out: Record<string, unknown> = {};
  for (const k of new Set([...Object.keys(now), ...Object.keys(was)])) if (JSON.stringify(now[k]) !== JSON.stringify(was[k])) out[k] = now[k] === undefined ? null : patchOfLook(now[k], was[k]);
  return out;
}
/** Whether two merge patches change the same place in a different way. */
export function meet(a: unknown, b: unknown): boolean {
  const plain = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
  return plain(a) && plain(b) ? Object.keys(a).some((k) => k in b && meet(a[k], b[k])) : JSON.stringify(a) !== JSON.stringify(b);
}
