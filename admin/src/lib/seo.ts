// How a page shows in search results and as a shared link, from what the draft holds. The rules are those of the server (src/render/page.ts).
import { loc, type Localized } from '../screens/shared';
import type { SiteSettings } from './session';

export interface Seo { title?: string; description?: string; image?: string; noindex?: boolean }
export type SeoField = keyof Seo;
/** A page or an entry with a page of its own. `summary`: the short text of an article, which stands in for a missing description. */
export interface SeoRow { key: string; kind: 'page' | 'entry'; id: string; type?: string; title: string; path: string; draft: boolean; home: boolean; summary?: string; cover?: string; seo: Seo; updatedAt?: string }
export type SeoEdits = Record<string, Seo>;

/** Google shows about this many Latin letters; what is wider ends in dots. A Chinese, Japanese or Korean character is as wide as two. */
export const TITLE_MAX = 60, TEXT_MIN = 70, TEXT_MAX = 160;
const WIDE = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\u3000-\u303f\uff01-\uff60]/u;
export const widthOf = (text: string): number => [...text].reduce((n, c) => n + (WIDE.test(c) ? 2 : 1), 0);
/** The characters of a text, and how many of its kind have room. `locale`: of a text that is still empty. */
export function roomFor(text: string, max: number, locale = ''): { n: number; max: number } {
  const n = [...text].length;
  return { n, max: n ? Math.round((max * n) / widthOf(text)) : /^(zh|ja|ko)\b/.test(locale) ? max / 2 : max };
}
/** What Google shows of a text: it ends after a whole word. */
export function cut(text: string, max: number): string {
  if (widthOf(text) <= max) return text;
  let out = '', width = 0;
  for (const c of text) { width += WIDE.test(c) ? 2 : 1; if (width > max) break; out += c; }
  return WIDE.test(out.at(-1)!) ? `${out}…` : `${out.replace(/\s+\S{0,20}$/, '')} …`;
}

export const isHome = (path: string, locale: string) => path === '/' || path === `/${locale}`;
export const titleBy = (template: string, title: string, name: string): string => template.replace(/%site|%s/g, (m) => (m === '%site' ? name : title));
const seoOf = (s: SiteSettings) => (s.seo ?? {}) as { titleTemplate?: string; image?: string; noindex?: boolean };
/** The title without one of its own. */
export function plainTitle(r: Pick<SeoRow, 'title' | 'home' | 'kind'>, s: SiteSettings): string {
  if (r.home && r.kind === 'page') return r.title === s.name ? s.name : `${s.name} | ${r.title}`;
  return titleBy(seoOf(s).titleTemplate ?? '%s | %site', r.title, s.name);
}
export const plainText = (r: Pick<SeoRow, 'summary'>, s: SiteSettings, locale: string): string => r.summary || loc(s.description as Localized | undefined, locale);
export const withEdits = (r: SeoRow, edits: SeoEdits): Seo => ({ ...r.seo, ...edits[r.key] });

export type SeoLack = 'noText' | 'long' | 'hidden';
/** What somebody should look at. Hidden pages and drafts need no texts. */
export function lacksOf(r: SeoRow, seo: Seo, s: SiteSettings): SeoLack[] {
  if (seo.noindex) return ['hidden'];
  if (r.draft) return [];
  const text = seo.description || r.summary;
  const long = widthOf(seo.title || plainTitle(r, s)) > TITLE_MAX || (!!seo.description && (widthOf(seo.description) > TEXT_MAX || widthOf(seo.description) < TEXT_MIN));
  return [...(text ? [] : ['noText' as const]), ...(long ? ['long' as const] : [])];
}

/** The operations that save `edits`, one for each page. An empty text takes the own one away. */
export function seoOps(rows: SeoRow[], edits: SeoEdits): { key: string; op: { cmd: string; input: Record<string, unknown> } }[] {
  return rows.filter((r) => edits[r.key]).map((r) => ({
    key: r.key,
    op: { cmd: r.kind === 'page' ? 'pages.update' : 'entries.update', input: { id: r.id, ifUpdatedAt: r.updatedAt, seo: Object.fromEntries(Object.entries(edits[r.key]!).map(([k, v]) => [k, typeof v === 'string' ? v.trim() || null : v || null])) } },
  }));
}

/** What the page says about itself in its head, as search engines and chats read it. */
export function headOf(html: string): { title: string; text: string; image: string } {
  // Without the styles: the rules of the admin forbid them, and the browser would report each one.
  const doc = new DOMParser().parseFromString(html.split(/<\/head>/i)[0]!.replace(/<style[\s>][\s\S]*?<\/style>/gi, ''), 'text/html');
  const meta = (q: string) => doc.querySelector(`meta[${q}]`)?.getAttribute('content') ?? '';
  return { title: doc.title, text: meta('name="description"'), image: meta('property="og:image"') };
}

/** The place in the admin that a note of the check is about. */
export function placeOf(where: string, pageOf: (section: string) => string | undefined): string[] | undefined {
  const [kind, ...rest] = where.split(':'), id = rest.join(':');
  if (kind === 'page') return ['pages', id];
  if (kind === 'section') { const page = pageOf(id); return page ? ['pages', page, 'sections', id] : ['pages']; }
  if (kind === 'redirect') return ['redirects'];
  if (kind === 'menu') return ['menus'];
  if (kind === 'form') return ['forms'];
  if (kind?.startsWith('settings')) return ['settings'];
  if (kind === 'tokens' || kind === 'component') return ['design'];
  return kind === 'pages' ? ['pages'] : undefined;
}
