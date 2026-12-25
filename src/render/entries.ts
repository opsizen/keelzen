// The entries of a site view in order, made once for each view: lists, the articles beside one, those related to it and the feed read them here, so
// that no card sorts or searches all entries again.
import { dateValue } from '../core/dates.js';
import { countsFor, refGroups, refTargets } from '../core/refs.js';
import type { Entry } from '../core/schema.js';
import type { SiteData } from '../core/site.js';
import type { UrlTable } from '../core/urls.js';

/** The entries of a type in one language, in one order. */
export interface Ordered {
  all: Entry[];
  /** What each of them is sorted by, a date as its moment. */
  keys: (string | number)[];
  /** Those with one of these values in a field, in the same order. An article counts for the categories above its own too. */
  having(field: string, values: string[]): Entry[];
}

const views = new WeakMap<SiteData, Map<string, Ordered>>();
/** `sort` as in a list: "order", "title", "-date" or a field. */
export function ordered(d: SiteData, type: string, locale: string, sort: string): Ordered {
  let view = views.get(d);
  if (!view) views.set(d, (view = new Map()));
  const key = `${type}|${locale}|${sort}`;
  let x = view.get(key);
  if (!x) view.set(key, (x = inOrder(d, type, locale, sort)));
  return x;
}

function inOrder(d: SiteData, type: string, locale: string, sort: string): Ordered {
  const desc = sort.startsWith('-'), key = sort.replace(/^-/, '');
  const sortBy = (e: Entry): string | number => (key === 'order' ? e.order : key === 'title' ? e.title.toLowerCase() : key === 'date' ? dateValue(e.date, d.settings.timezone) : (e.fields[key] as string | number) ?? '');
  // Snapshots hold only published entries; the draft preview shows drafts too.
  const sorted = d.entries.filter((e) => e.type === type && e.locale === locale).map((e) => [e, sortBy(e)] as const).sort(([a, x], [b, y]) => {
    const c = typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y));
    return (desc ? -c : c) || a.title.localeCompare(b.title);
  });
  const all = sorted.map(([e]) => e);

  const place = new Map(all.map((e, i) => [e, i]));
  const fields = new Map<string, Map<string, Entry[]>>();
  const valuesOf = (e: Entry, field: string): string[] => {
    if (field === 'id' || field === 'slug') return [e[field]];
    const f = d.types.get(type)?.fields.find((x) => x.name === field), v = e.fields[field];
    const groups = f?.type === 'ref' ? countsFor(d, e, f) : [];
    return groups.length ? groups : Array.isArray(v) ? v.map(String) : [String(v ?? '')];
  };
  const having = (field: string, values: string[]): Entry[] => {
    let by = fields.get(field);
    if (!by) {
      fields.set(field, (by = new Map()));
      for (const e of all) for (const v of new Set(valuesOf(e, field))) by.set(v, by.get(v) ?? []).get(v)!.push(e);
    }
    const lists = [...new Set(values)].flatMap((v) => (by.has(v) ? [by.get(v)!] : []));
    return lists.length < 2 ? lists[0] ?? [] : [...new Set(lists.flat())].sort((a, b) => place.get(a)! - place.get(b)!);
  };
  return { all, keys: sorted.map(([, x]) => x), having };
}

/**
 * How many published entries of a type name this one, like the articles of a category, a tag or an author; undefined when it has no field for that. With
 * those of the categories below it, or only its `own`. Without a type: those of all kinds of articles.
 */
export function countOf(d: SiteData, e: Entry, o: { of?: string; own: boolean }): number | undefined {
  const fields = [...d.types].filter(([id, type]) => (o.of ? id === o.of : type.kind === 'article')).flatMap(([id, type]) => type.fields.filter((f) => f.type === 'ref' && f.to === e.type).map((f) => [id, f.name] as const));
  if (!fields.length) return undefined;
  return new Set(fields.flatMap(([id, field]) => ordered(d, id, e.locale, '-date').having(field, [e.group])
    .filter((x) => x.status === 'published' && (!o.own || refGroups(x.fields[field]).includes(e.group))))).size;
}

/** Entries of a type with a page in `locale`, newest first. */
export const newestArticles = (d: SiteData, table: UrlTable, type: string, locale: string): Entry[] => ordered(d, type, locale, '-date').all.filter((e) => table.pathOf('entry', e.id));

const rows = new WeakMap<UrlTable, Map<string, Map<Entry, Entry[]>>>();
/**
 * With each entry those that name the same one first in a ref field, newest first; without those that name none. Of several the first with a page counts,
 * so of categories the one in the breadcrumb. Made once for each table of addresses.
 */
function rowsBy(d: SiteData, table: UrlTable, type: string, locale: string, field: string): Map<Entry, Entry[]> {
  let kept = rows.get(table);
  if (!kept) rows.set(table, (kept = new Map()));
  const key = `${type}|${locale}|${field}`, to = d.types.get(type)!.fields.find((f) => f.name === field)?.to ?? '';
  let rowOf = kept.get(key);
  if (!rowOf) {
    kept.set(key, (rowOf = new Map()));
    const row = new Map<Entry, Entry[]>();
    for (const e of ordered(d, type, locale, '-date').all) {
      const named = refTargets(d.entries, to, e.fields[field], locale), first = named.find((x) => table.pathOf('entry', x.id)) ?? named[0];
      if (!first) continue;
      if (!row.has(first)) row.set(first, []);
      row.get(first)!.push(e);
      rowOf.set(e, row.get(first)!);
    }
  }
  return rowOf;
}

/**
 * The entry with a page beside this one in the order of dates. `same`: a ref field; where this one names any there, only those that name the same one
 * first. So the way back leads here again, and no article of a category below comes between.
 */
export function beside(d: SiteData, table: UrlTable, e: Entry, which: 'previous' | 'next', same?: string): Entry | undefined {
  const among = (same && rowsBy(d, table, e.type, e.locale, same).get(e)) || ordered(d, e.type, e.locale, '-date').all, at = among.indexOf(e), way = which === 'previous' ? 1 : -1;
  for (let i = at + way; at >= 0 && among[i]; i += way) if (table.pathOf('entry', among[i]!.id)) return among[i];
  return undefined;
}

/**
 * The entries of a type that share most with this one: categories, those above them, and tags, but not the author. Among equals the nearest in date goes
 * before, so that an old article is offered too, and the newest where this one has no date, like a product. `among`: only these. `there`: those that the
 * page shows already, as previous and next; they come only where too few others share anything.
 */
export function relatedTo(d: SiteData, e: Entry, type: string, limit: number, o: { among?: Entry[]; there?: Set<Entry> } = {}): Entry[] {
  const linked = (id: string) => (d.types.get(id)?.fields ?? []).filter((f) => f.type === 'ref' && d.types.get(f.to!)?.kind !== 'author');
  const { all, keys, having } = ordered(d, type, e.locale, '-date'), shared = new Map<Entry, number>();
  const seen = new Set<string>();
  for (const f of linked(e.type)) for (const group of countsFor(d, e, f)) {
    if (seen.has(`${f.to}|${group}`)) continue;
    seen.add(`${f.to}|${group}`);
    for (const x of new Set(linked(type).filter((y) => y.to === f.to).flatMap((y) => having(y.name, [group])))) shared.set(x, (shared.get(x) ?? 0) + 1);
  }
  // Articles that came in on one day are all as near: then those beside it in the list, which are not the same for each.
  const may = o.among && new Set(o.among), at = dateValue(e.date, d.settings.timezone), place = all.indexOf(e);
  const fits = (x: Entry) => { const n = shared.get(x) ?? 0; return !o.there?.has(x) ? n : n ? .5 : -1; };
  return all.map((x, i) => ({ x, fits: fits(x), apart: e.date ? Math.abs(Number(keys[i]) - at) : -Number(keys[i]), away: Math.abs(i - place) }))
    .filter(({ x }) => x.id !== e.id && (!may || may.has(x))).sort((a, b) => b.fits - a.fits || a.apart - b.apart || a.away - b.away).slice(0, limit).map(({ x }) => x);
}
