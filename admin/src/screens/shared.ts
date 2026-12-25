// Shapes returned by the command API that several screens use, plus small pure helpers (unit tested).
import { siteMedia } from '../../../src/core/media';
import { isPlainObject } from '../../../src/core/util';

export interface JournalEntry { id: number; at: string; actor: string; via: string; command: string; args: unknown; ok: boolean; error: string | null }
export interface PageSummary { id: string; locale: string; slug: string; title: string; status: 'draft' | 'published'; path: string | null; group: string; sections: string[]; parent?: string; /** It shows the results of a search. */ search?: true; /** It stands at wrong addresses: no link can lead there. */ notFound?: true }
/** Address of a file of a site as the draft has it; the plain address shows the live one of the site that this host serves. */
export const draftSrc = (m: MediaItem, site: string) => siteMedia(`${m.src}?v=${m.sha.slice(0, 16)}`, site);
export interface MediaItem { path: string; mime: string; size: number; width?: number; height?: number; alt?: string; alts?: Record<string, string>; sha: string; createdAt: string; src: string }
export interface MenuItem { label: string; href?: string; children?: MenuItem[] }
export type Localized = string | Record<string, string>;

/** Journal actors are written as "name (id)", for a person as "Ann Miller (per_id)", for a connected app as "ChatGPT (owner) (app_id)"; show the name. */
export const actorName = (a: string) => a.replace(/\s*\((?:cli|(?:tok|app|per)_[^)]*)\)\s*$/, '') || a;

/** Group pages by translation group: one row per group, one cell per locale. */
export function translationMatrix(pages: PageSummary[], locales: string[]): { group: string; byLocale: Record<string, PageSummary | undefined>; missing: string[] }[] {
  const groups = new Map<string, Record<string, PageSummary | undefined>>();
  for (const p of pages) {
    const row = groups.get(p.group) ?? {};
    row[p.locale] = p;
    groups.set(p.group, row);
  }
  return [...groups].map(([group, byLocale]) => ({ group, byLocale, missing: locales.filter((l) => !byLocale[l]) }));
}

/** Text of a localized value for a locale (falls back to the first value). */
export function loc(v: Localized | undefined, locale: string): string {
  if (v === undefined) return '';
  if (typeof v === 'string') return v;
  return v[locale] ?? Object.values(v)[0] ?? '';
}

export const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** The parts of a value under these keys; a text that is one for all languages is that of each. */
const partsOf = (x: unknown, keys: string[]): Record<string, unknown> => (isPlainObject(x) ? x : typeof x === 'string' ? Object.fromEntries(keys.map((k) => [k, x])) : {});
/** A text of a site with these languages after `text` was typed in one of them: the others keep theirs, also one that is switched off. */
export const typedIn = (was: Localized | null, locale: string, text: string, locales: string[]): Localized =>
  (locales.length < 2 && !isPlainObject(was) ? text : { ...partsOf(was, locales) as Record<string, string>, [locale]: text });
/** Null when no language has any words of it. */
export const written = (v: Localized) => ((typeof v === 'string' ? [v] : Object.values(v)).some((x) => x.trim()) ? v : null);
/**
 * What a form shows after the server answered: `stored`, except where the form was changed since it was `was`. Of a field that has parts, like a text in
 * each language, only the changed ones stay.
 */
export function mergeTyped<T>(now: T, was: T, stored: T): T {
  if (same(now, was)) return stored;
  const keys = [...new Set([stored, now].flatMap((x) => (isPlainObject(x) ? Object.keys(x) : [])))], [old, there] = [partsOf(was, keys), partsOf(stored, keys)];
  if (isPlainObject(now)) return Object.fromEntries(keys.map((k) => [k, mergeTyped(now[k], old[k], there[k])]).filter(([, v]) => v !== undefined)) as T;
  // One text for all languages, and somebody gave them texts of their own since: it goes where the old one still stands.
  const mine = typeof now === 'string' ? keys.filter((k) => same(there[k], old[k])) : [];
  return mine.length ? { ...there, ...partsOf(now, mine) } as T : now;
}

/** Whether `stored` has another new text for something that changed in the form too: then mergeTyped does not keep all of theirs. */
export function clashes<T>(now: T, was: T, stored: T): boolean {
  const all = mergeTyped(now, was, stored);
  return !same(mergeTyped(stored, was, all), all);
}

/** The source of a revision, cut down to the lines that differ with two lines around them; null: the record was not there. */
export function changedText(before: string | null, after: string | null): { before: string | null; after: string | null } {
  const [a, b] = [before, after].map((s) => (s ?? '').split('\n')) as [string[], string[]];
  if (before === null || after === null) return { before: before && a.join('\n'), after: after && b.join('\n') };
  let top = 0, end = 0;
  while (top < a.length && top < b.length && a[top] === b[top]) top++;
  while (end < a.length - top && end < b.length - top && a[a.length - 1 - end] === b[b.length - 1 - end]) end++;
  const from = Math.max(0, top - 2), rest = Math.max(0, end - 2);
  const cut = (l: string[]) => [...(from ? ['…'] : []), ...l.slice(from, l.length - rest), ...(rest ? ['…'] : [])].join('\n');
  return { before: cut(a), after: cut(b) };
}

/** Move an item of a list up (-1) or down (+1); returns a new list (unchanged when out of range). */
export function moveItem<T>(list: T[], index: number, dir: -1 | 1): T[] {
  const j = index + dir;
  if (j < 0 || j >= list.length) return list;
  const out = [...list];
  [out[index], out[j]] = [out[j]!, out[index]!];
  return out;
}

// ---- color contrast (WCAG 2) ----
export function hexToRgb(hex: string): [number, number, number] | null {
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return null;
  const h = m[1]!.length === 3 ? m[1]!.split('').map((c) => c + c).join('') : m[1]!;
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
}
export function luminance([r, g, b]: [number, number, number]): number {
  const f = (c: number) => { const s = c / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; };
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
}
export function contrastRatio(a: string, b: string): number {
  const x = hexToRgb(a), y = hexToRgb(b);
  if (!x || !y) return 0;
  const [l1, l2] = [luminance(x), luminance(y)].sort((p, q) => q - p) as [number, number];
  return Math.round(((l1 + 0.05) / (l2 + 0.05)) * 100) / 100;
}

/** MCP client configs for the "Connect an AI agent" panel. `site`: named in a header, for an address that does not tell the site. */
export function mcpConfigs(origin: string, token: string, name = 'keelzen', site?: string) {
  const url = `${origin}/mcp`;
  const headers = { Authorization: `Bearer ${token}`, ...(site ? { 'X-Keelzen-Site': site } : {}) };
  return {
    claudeCode: `claude mcp add --transport http ${name} ${url}${Object.entries(headers).map(([k, v]) => ` --header "${k}: ${v}"`).join('')}`,
    cursor: JSON.stringify({ mcpServers: { [name]: { url, headers } } }, null, 2),
    generic: JSON.stringify({ type: 'streamable-http', url, headers }, null, 2),
  };
}

/** Fields of an item type declaration (types.set) used to generate entry forms. */
export interface TypeField { name: string; label: string; type: 'text' | 'richtext' | 'number' | 'money' | 'bool' | 'date' | 'select' | 'image' | 'url' | 'ref'; required?: boolean; options?: { slug: string; name: Localized }[]; to?: string; many?: boolean }
/** A page, or the page of an entry, that shows entries of the type. */
/** `form`: the page has no list of them, only a form that offers them. */
export interface ShownOn { kind: 'page' | 'entry'; id: string; title: string; locale: string; status?: 'published' | 'draft'; path: string | null; form?: boolean }
export interface ItemType { id: string; name: string; kind?: 'article' | 'category' | 'author'; fields: TypeField[]; url?: string; template?: string; card?: string; sort?: string; order?: number; entries?: number; usedOn?: ShownOn[] }

/** A page or an entry in one of its languages. pages.get and entries.get name all of them, with the one that was asked for. */
export interface InLanguage { id: string; locale: string; status: 'draft' | 'published' }
/** An entry as entries.get returns it; entries.list leaves out seo and translations. */
export interface Entry { id: string; type: string; locale: string; group: string; slug: string; title: string; status: 'draft' | 'published'; order: number; fields: Record<string, unknown>; path: string | null; /** The path is not the one of the type. */ ownPath?: boolean; date?: string; seo?: { title?: string; description?: string }; updatedAt?: string; translations?: InLanguage[] }

/** Item types whose entries can have a page: with an address of the type, or with one of their own. */
export const typesWithPages = (types: ItemType[] | undefined): ItemType[] => (types ?? []).filter((x) => x.url || x.template);

/** Item types that make a blog. */
export const articleTypes = (types: ItemType[] | undefined): ItemType[] => (types ?? []).filter((x) => x.kind === 'article');

/** Translation groups stored in a ref field: one text, or a list when the field has many. */
export const refValues = (v: unknown): string[] => (Array.isArray(v) ? v : [v]).filter((x): x is string => typeof x === 'string' && x !== '');

const dayOf = (at: Date, tz: string) => {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(at).map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day}`;
};
/** The day (YYYY-MM-DD) of an entry date, which is a day already or a full time with its offset. */
export const dayIn = (date: string, tz: string) => (date.length > 10 && !isNaN(Date.parse(date)) ? dayOf(new Date(date), tz) : date);
export const today = (tz: string) => dayOf(new Date(), tz);

/** Convert form strings to typed field values for entries.create/update ('' → null = unset). */
export function coerceField(f: TypeField, raw: string | boolean): unknown {
  if (f.type === 'bool') return !!raw;
  const s = String(raw);
  if (s.trim() === '') return null;
  if (f.type === 'number' || f.type === 'money') { const n = Number(s.replace(/^(-?\d+),(\d{1,2})$/, '$1.$2')); return Number.isFinite(n) ? n : s; }
  return s;
}
