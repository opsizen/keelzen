// Self-hosted font catalog (latin subset only) and the CSS that loads it. Metrics come from the generated catalog,
// so fallback faces can be size-adjusted and text does not shift when web fonts arrive (CLS ≈ 0).
import { FONTS, type FontMeta } from '../generated/fonts.js';
import type { Tokens } from './schema.js';
import { facesCss, siteFamily, siteWeight, type SiteFonts } from './site-fonts.js';

export const fontInfo = (id: string): FontMeta | undefined => FONTS.find((f) => f.id === id);
export const fontCatalog = () => FONTS.map((f) => ({ id: f.id, family: f.family, category: f.category, weights: f.weights }));
export const nearestWeight = (avail: number[], w: number) => avail.reduce((b, x) => (Math.abs(x - w) < Math.abs(b - w) ? x : b), avail[0] ?? 400);

type Family = Pick<FontMeta, 'family' | 'category' | 'metrics'>;
/** A built-in family, or a font of the site. */
const familyOf = (id: string, own?: SiteFonts): Family | undefined => {
  const site = own?.get(id);
  return fontInfo(id) ?? (site && siteFamily(site));
};

const fallbackName = (f: Family) => `${f.family} Fallback`;
const SERIF = new Set(['serif', 'display']);
const pct = (n: number) => `${Math.round(n * 10000) / 100}%`;

/**
 * Local fallback fonts, regular and bold. `width` is the average advance (em) of the sample text in scripts/gen-assets.mjs,
 * measured from Arial / Times New Roman (Liberation Sans / Serif share their widths).
 */
const FALLBACKS = {
  sans: {
    regular: { src: 'local("Arial"),local("ArialMT"),local("Liberation Sans")', width: 0.4683 },
    bold: { src: 'local("Arial Bold"),local("Arial-BoldMT"),local("Liberation Sans Bold")', width: 0.4955 },
  },
  serif: {
    regular: { src: 'local("Times New Roman"),local("TimesNewRomanPSMT"),local("Liberation Serif")', width: 0.4314 },
    bold: { src: 'local("Times New Roman Bold"),local("TimesNewRomanPS-BoldMT"),local("Liberation Serif Bold")', width: 0.4528 },
  },
};

/**
 * Metric-adjusted local fallback for one web-font weight: same weight, bold local face from 600 up, scaled so the average
 * width matches (size-adjust) and line metrics divided by that scale, so line breaks, chip widths and heights do not move
 * when the web font swaps in.
 */
function fallbackFace(f: Family, weight: number): string {
  const m = f.metrics;
  if (!m || f.category === 'handwriting') return '';
  const local = (SERIF.has(f.category) ? FALLBACKS.serif : FALLBACKS.sans)[weight >= 600 ? 'bold' : 'regular'];
  const width = m.widths?.[weight] ?? m.widths?.[nearestWeight(Object.keys(m.widths ?? {}).map(Number), weight)];
  const scale = width ? width / local.width : 1;
  const size = width ? `;size-adjust:${pct(scale)}` : '';
  return `@font-face{font-family:"${fallbackName(f)}";font-style:normal;font-weight:${weight};src:${local.src}${size};ascent-override:${pct(m.ascent / m.unitsPerEm / scale)};descent-override:${pct(m.descent / m.unitsPerEm / scale)};line-gap-override:${pct(m.lineGap / m.unitsPerEm / scale)}}`;
}

export function fontStack(id: string, own?: SiteFonts): string {
  const f = familyOf(id, own);
  const generic = !f ? 'system-ui,-apple-system,"Segoe UI",Roboto,sans-serif'
    : f.category === 'handwriting' ? 'cursive'
      : SERIF.has(f.category) ? 'Georgia,"Times New Roman",serif' : 'system-ui,-apple-system,"Segoe UI",Roboto,sans-serif';
  return f ? `"${f.family}",${f.metrics && f.category !== 'handwriting' ? `"${fallbackName(f)}",` : ''}${generic}` : generic;
}

export interface FontPlan { css: string; files: string[]; preload: string[] }

/**
 * @font-face rules for the families and weights a site uses. Body: its weight + 700; heading: its weight; accent: its weight.
 * Preloads only the body file (the bulk of the text). `own`: the fonts of the site; `files` and `preload` are about the built-in ones,
 * site-fonts.ts has the files of the others.
 */
export function fontPlan(t: Tokens, own?: SiteFonts, urlBase = '/_kz/fonts/'): FontPlan {
  const want = new Map<string, Set<number>>();
  const add = (id: string, ws: number[]) => {
    const f = fontInfo(id), site = own?.get(id);
    if (!f && !site) return;
    const s = want.get(id) ?? new Set<number>();
    for (const w of ws) s.add(f ? nearestWeight(f.weights, w) : siteWeight(site!, w));
    want.set(id, s);
  };
  const extra = (r: { weights?: number[] }) => r.weights ?? [];
  const bodyW = t.fonts.body.weight ?? 400;
  add(t.fonts.body.family, [bodyW, 700, ...extra(t.fonts.body)]);
  add(t.fonts.heading.family, [t.fonts.heading.weight ?? 700, ...extra(t.fonts.heading)]);
  if (t.fonts.accent) add(t.fonts.accent.family, [t.fonts.accent.weight ?? 400, ...extra(t.fonts.accent)]);
  const css: string[] = [];
  const files: string[] = [];
  for (const [id, ws] of want) {
    const f = fontInfo(id);
    if (!f) {
      const site = own!.get(id)!;
      css.push(facesCss(id, site), ...[...ws].sort((a, b) => a - b).map((w) => fallbackFace(siteFamily(site), w)));
      continue;
    }
    for (const w of [...ws].sort((a, b) => a - b)) {
      const name = `${id}-latin-${w}-normal.woff2`;
      files.push(name);
      css.push(`@font-face{font-family:"${f.family}";font-style:normal;font-display:swap;font-weight:${w};src:url(${urlBase}${name}) format("woff2");unicode-range:${f.range}}`);
      css.push(fallbackFace(f, w));
    }
  }
  const bf = fontInfo(t.fonts.body.family);
  const preload = bf ? [`${bf.id}-latin-${nearestWeight(bf.weights, bodyW)}-normal.woff2`] : [];
  return { css: css.join(''), files, preload };
}

export const isFontFile = (name: string) => /^[a-z0-9-]+-latin-\d{3}-normal\.woff2$/.test(name) && FONTS.some((f) => name.startsWith(f.id + '-latin-'));
