// Where a site uses what it has: the pages that show the entries of an item type or the results of a search, read from their sections with the
// components, cards and forms that they name; and whatever names a record that is about to go away.
import { childEls, getAttr, parse } from './html/ops.js';
import { localeStr, type MenuItem, type Page } from './schema.js';
import type { SiteData } from './site.js';
import { buildUrlTable, pathIn, readablePath, samePlaces, shortAddress, type UrlTable } from './urls.js';
import { isPlainObject, remade, sameJson, tryDecode } from './util.js';

/** A page, or the page of an entry, with those of its sections that show the type. `path` is null when it has no address; `form`: only a form there offers the entries. */
export interface ShownOn { kind: 'page' | 'entry'; id: string; title: string; locale: string; status: 'published' | 'draft'; path: string | null; sections: string[]; form?: true }

const TAG = /<kz-(slot|component|form)\b((?:"[^"]*"|'[^']*'|[^>"'])*)>/gi;
function attrOf(attrs: string, name: string): string | undefined {
  const m = new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'>]+))`, 'i').exec(attrs);
  return m ? m[1] ?? m[2] ?? m[3] : undefined;
}

/** The tags of a fragment that the server fills, with those of its components and of the cards in its lists. */
function tagsIn(d: SiteData, html: string): { tag: string; name: string; of: (attr: string) => string | undefined }[] {
  const out: ReturnType<typeof tagsIn> = [], components = new Set<string>();
  const read = (part: string) => {
    for (const [, tag, attrs] of part.replace(/<!--[\s\S]*?-->/g, '').matchAll(TAG)) {
      const x = { tag: tag!.toLowerCase(), name: attrOf(attrs!, 'name') ?? '', of: (attr: string) => attrOf(attrs!, attr) };
      out.push(x);
      if (x.tag === 'component') components.add(x.name);
      if (x.tag === 'slot' && x.name === 'list') components.add(x.of('card') ?? d.types.get(x.of('of') ?? '')?.card ?? '');
    }
  };
  read(html);
  for (const name of components) read(d.components.get(name)?.html ?? ''); // grows while it runs
  return out;
}

/** The item types whose entries a fragment shows: true when it lists them, itself or in its components and cards, false when they are only the choices of a form. */
function typesIn(d: SiteData, html: string): Map<string, boolean> {
  const types = new Map<string, boolean>();
  for (const { tag, name, of } of tagsIn(d, html)) {
    if (tag === 'form') for (const f of d.forms.get(name)?.fields ?? []) { if (f.optionsFrom) types.set(f.optionsFrom.type, types.get(f.optionsFrom.type) ?? false); }
    if (tag === 'slot' && name === 'list') types.set(of('of') ?? '', true);
  }
  return types;
}

/** Whether results of a search stand in this HTML: it has <kz-slot name="search">, not only the field that leads to another page. */
const hasResults = (d: SiteData, html = ''): boolean => tagsIn(d, html).some((x) => x.tag === 'slot' && x.name === 'search' && x.of('results') === undefined);
/** Whether a page shows the results of a search. */
export const showsSearch = (d: SiteData, page: Pick<Page, 'sections'>): boolean => page.sections.some((id) => hasResults(d, d.sections.get(id)));
/** Whether a website has a search at all: in a section, a component (each template and card is one) or the text of an entry, where the same tags are filled. */
export function hasSearch(d: SiteData): boolean {
  // There can be thousands of texts, and hardly one has a tag.
  const has = (html: unknown) => typeof html === 'string' && /kz-slot/i.test(html) && hasResults(d, html);
  return [...d.sections.values()].some(has) || [...d.components.values()].some((c) => has(c.html)) || d.entries.some((e) => d.types.get(e.type)?.fields.some((f) => f.type === 'richtext' && has(e.fields[f.name])));
}

/** The addresses of the pages that show a product, with its slot in a section or in a component of one. */
export function productPages(d: SiteData, table: UrlTable, id: string): string[] {
  const shows = (section: string) => { const html = d.sections.get(section); return !!html && tagsIn(d, html).some((x) => x.tag === 'slot' && x.name === 'product' && x.of('of') === id); };
  return ([['page', d.pages], ['entry', d.entries]] as const).flatMap(([kind, list]) => list.flatMap((x) => (x.sections.some(shows) || (kind === 'entry' && 'type' in x && shownBy(d, x.type, id)) ? [table.pathOf(kind, x.id) ?? []].flat() : [])));
}
/** Whether the template of an item type has the slot of a product. */
const shownBy = (d: SiteData, type: string, id: string): boolean => tagsIn(d, d.components.get(d.types.get(type)?.template ?? '')?.html ?? '').some((x) => x.tag === 'slot' && x.name === 'product' && x.of('of') === id);

/** For each item type the pages whose sections show its entries, drafts included: first those that list them, then those where a form offers them. `table`: with the addresses of drafts too. */
export function typesOnPages(d: SiteData, table: UrlTable): Map<string, ShownOn[]> {
  const inSection = new Map([...d.sections].map(([id, html]) => [id, typesIn(d, html)]));
  const lists = new Map<string, ShownOn[]>(), forms = new Map<string, ShownOn[]>();
  for (const [kind, list] of [['page', d.pages], ['entry', d.entries]] as const) {
    for (const x of list) {
      const shown = new Map<string, string[]>(), listed = new Set<string>();
      for (const s of x.sections) for (const [type, list] of inSection.get(s) ?? []) { shown.set(type, [...(shown.get(type) ?? []), s]); if (list) listed.add(type); }
      for (const [type, sections] of shown) {
        const out = listed.has(type) ? lists : forms;
        out.set(type, [...(out.get(type) ?? []), { kind, id: x.id, title: x.title, locale: x.locale, status: x.status, path: table.pathOf(kind, x.id) ?? null, sections, ...(listed.has(type) ? {} : { form: true }) }]);
      }
    }
  }
  for (const [type, pages] of forms) lists.set(type, [...(lists.get(type) ?? []), ...pages]);
  return lists;
}

/** `id` as in the revisions; of a setting its path, like "header.cta.href". */
export interface Named { entity: string; id: string; title?: string }
/**
 * Something that is there and names what goes away. A text is told by the pages that show it, with a `section` of theirs that does; an entry has its
 * `type`. `as`, of a page and a section on it: "hidden" when it stays there and visitors no longer see it, "back" when it was deleted and is there again.
 */
export interface UsedBy extends Named { type?: string; section?: string; gone: Named; as?: 'hidden' | 'back' }
export const keyOf = (x: Named) => `${x.entity}:${x.id}`;
/** The same for the same thing that happens at the same place. */
export const useKey = (x: UsedBy) => [keyOf(x), keyOf(x.gone), x.as ?? 'gone'].join(' ');
const HAPPENS = { gone: (what: string) => `is without ${what}`, hidden: (what: string) => `shows ${what} no more (hidden)`, back: (what: string) => `has ${what} again (it was deleted since)` };
/** The same in words, for errors and warnings. */
export const useText = (x: UsedBy) => `${keyOf(x)}${x.title ? ` ("${x.title}")` : ''} ${HAPPENS[x.as ?? 'gone'](keyOf(x.gone))}`;

/** The pages and entries that list a section. */
export const listingIt = (d: Pick<SiteData, 'pages' | 'entries'>, id: string) => [...d.pages.map((x) => ({ ...x, entity: 'page' })), ...d.entries.map((x) => ({ ...x, entity: 'entry' }))].filter((x) => x.sections.includes(id));

const FILE = /(?:\/|["'(=\s])media\/(?!_v\/)([^"'\\\s)?#<>,]+)/g, LINK = /\s(?:href|results)\s*=\s*(?:"(\/[^"]*)"|'(\/[^']*)')/gi, ELEMENT = /<([a-z][a-z0-9]*-[a-z0-9-]*)/g;
/** What a text names: "component:<name>", "form:<id>", "type:<id>", "media:<path>", "element:<name>", "link:<address>". */
function namesIn(text: string): string[] {
  const html = text.replace(/<!--[\s\S]*?-->/g, '');
  return [
    ...[...html.matchAll(TAG)].flatMap(([, tag, attrs]) => {
      const of = (attr: string, kind: string) => { const v = attrOf(attrs!, attr); return v ? [`${kind}:${v}`] : []; };
      return /^slot$/i.test(tag!) ? [...(attrOf(attrs!, 'name') === 'list' ? of('of', 'type') : []), ...of('card', 'component')] : of('name', tag!.toLowerCase());
    }),
    ...[...html.matchAll(FILE)].map((m) => `media:${tryDecode(m[1]!) ?? m[1]}`),
    ...[...html.matchAll(LINK)].map((m) => `link:${m[1] ?? m[2]}`),
    ...[...html.matchAll(ELEMENT)].filter((m) => !m[1]!.startsWith('kz-')).map((m) => `element:${m[1]}`),
    ...(html.startsWith('/') ? [`link:${html}`] : []),
  ];
}
/** The texts of a value, each with its path. */
const textsOf = (v: unknown, path = ''): [path: string, text: string][] => (typeof v === 'string' ? [[path, v]] : typeof v !== 'object' || v === null ? []
  : Array.isArray(v) ? v.flatMap((x) => textsOf(x, path)) : Object.entries(v).flatMap(([k, x]) => textsOf(x, path ? `${path}.${k}` : k)));
const namesOf = (v: unknown): string[] => textsOf(v).flatMap(([, text]) => namesIn(text));
const linksOf = (items: MenuItem[]): string[] => items.flatMap((x) => [...namesIn(x.href ?? ''), ...linksOf(x.children ?? [])]);

/** A text by language, like {"en":"Book","vi":"Đặt lịch"}. */
export const byLanguage = (v: unknown): v is Record<string, string> => isPlainObject(v) && Object.entries(v).every(([k, x]) => typeof x === 'string' && localeStr.safeParse(k).success);
/** Where a value has a text in a language, each with its path. */
const textsIn = (v: unknown, locale: string, path = ''): string[] => (byLanguage(v) ? (v[locale]?.trim() ? [path] : [])
  : typeof v !== 'object' || v === null ? [] : Object.entries(v).flatMap(([k, x]) => textsIn(x, locale, Array.isArray(v) ? path : path ? `${path}.${k}` : k)));
/** Everything that is written in a language: pages, entries (`type`) and menus, and what has a text in it beside those in others. */
export function writtenIn(d: SiteData, locale: string): (Named & { type?: string })[] {
  const mine = (x: { locale: string }) => x.locale === locale, has = (v: unknown) => textsIn(v, locale).length > 0;
  return [
    ...d.pages.filter(mine).map((p) => ({ entity: 'page', id: p.id, title: p.title })), ...d.entries.filter(mine).map((e) => ({ entity: 'entry', id: e.id, title: e.title, type: e.type })),
    ...[...d.menus].flatMap(([id, items]) => (items.length && id.endsWith(`:${locale}`) ? [{ entity: 'menu', id }] : [])),
    ...[...new Set(textsIn(d.settings, locale))].map((id) => ({ entity: 'settings', id })),
    ...[...d.forms].flatMap(([id, f]) => (has(f) ? [{ entity: 'form', id }] : [])), ...[...d.types].flatMap(([id, t]) => (has(t) ? [{ entity: 'type', id, title: t.name }] : [])),
    ...[...d.media].flatMap(([id, m]) => (m.alts?.[locale] ? [{ entity: 'media', id }] : [])),
  ];
}

/** Leads the links in a record elsewhere. */
export type Relink = <T>(entity: string, v: T) => T;
/**
 * Lets each link in a record of `was` lead to the same page or feed in `is`, where that has another address, also one that it only would have (UrlTable.unseen), and also a link to
 * the address that a page had before. Undefined: all of them have the one they had.
 */
export function relinker(was: SiteData, is: SiteData): Relink | undefined {
  const from = buildUrlTable(was, { drafts: true }), to = buildUrlTable(is, { drafts: true });
  const now = (path: string) => { const left = from.redirects.get(path); return pathIn(from, to, path) ?? (left?.auto ? pathIn(from, to, readablePath(left.to)) : undefined) ?? path; };
  if ([from, from.unseen].every((t) => [...(t?.byPath.keys() ?? [])].every((path) => now(path) === path))) return undefined;
  const follow = (link: string): string => {
    if (!/^\/(?!\/)/.test(link)) return link;
    if (from.shortIn(link)) return link; // "/?p=5" has a redirect, whatever stands at "/"
    const [, path = '', rest = ''] = /^([^?#]*)(.*)$/s.exec(link) ?? [], old = readablePath(path), at = now(old);
    return at === old ? link : at + (at !== '/' && /[^/]\/$/.test(path) ? '/' : '') + rest;
  };
  const inText = (text: string) => (text.startsWith('/') ? follow(text) : text.replace(LINK, (all: string, a?: string, b?: string) => { const link = (a ?? b)!; return all.slice(0, -link.length - 1) + follow(link) + all.slice(-1); }));
  const inTexts = <T>(v: T): T => remade(v, (x, key) => (typeof x === 'string' && key !== 'css' ? inText(x) : undefined));
  const linksAt = <T>(v: T, name: string): T => remade(v, (x, key) => (typeof x === 'string' && key === name ? follow(x) : undefined));
  const inParts = <T>(v: T, ...names: string[]): T => remade(v, (x, key) => (key === undefined ? undefined : names.includes(key) ? inTexts(x) : x));
  return (entity, v) => (['section', 'settings', 'component', 'form'].includes(entity) ? inTexts(v) : entity === 'page' ? inParts(v, 'seo') : entity === 'entry' ? inParts(v, 'seo', 'fields')
    : entity === 'menu' ? linksAt(v, 'href') : entity === 'redirect' ? linksAt(v, 'to') : v);
}
/** A site, with the main language from when each of those went that an older release let go (`mains`): it led no link on, so what is written in them has the addresses from before. */
export type Since = SiteData & { mains?: ReadonlyMap<string, string> };
/** The language that each page, entry and menu is written in, and each section: that of a page that lists it, first one that the site has. */
export function languagesIn(d: SiteData): Map<string, string> {
  const out = new Map([...d.menus.keys()].map((id) => [`menu:${id}`, id.slice(id.lastIndexOf(':') + 1)]));
  for (const [entity, list] of [['page', d.pages], ['entry', d.entries]] as const) for (const x of list) {
    out.set(`${entity}:${x.id}`, x.locale);
    for (const s of x.sections) if (!d.settings.locales.includes(out.get(`section:${s}`) ?? '')) out.set(`section:${s}`, x.locale);
  }
  return out;
}
/** The site with the addresses that links have in what is written in `L`. */
export function knownTo(d: Since, L: string | undefined): SiteData {
  const main = L === undefined ? undefined : d.mains?.get(L);
  return main === undefined ? d : { ...d, settings: { ...d.settings, defaultLocale: main } };
}
/** Whether a link in what is written in `L` has an address that its page has now, and did not have with the main language of `mains`. */
export function ledOn(d: Since, L: string): boolean {
  const languages = languagesIn(d), mine = (key: string) => languages.get(key) === L, [now, then] = [d, knownTo(d, L)].map((x) => buildUrlTable(x, { drafts: true })) as [UrlTable, UrlTable];
  const at = (t: UrlTable, link: string) => [t, t.unseen].some((x) => x?.byPath.has(readablePath(link)));
  return [
    ...[...d.sections].flatMap(([id, html]) => (mine(`section:${id}`) ? namesIn(html) : [])), ...d.entries.flatMap((e) => (mine(`entry:${e.id}`) ? namesOf(e.fields) : [])),
    ...[...d.menus].flatMap(([id, items]) => (mine(`menu:${id}`) ? linksOf(items) : [])),
  ].some((x) => x.startsWith('link:/') && at(now, x.slice('link:'.length)) && !at(then, x.slice('link:'.length)));
}
/** `is`, which came out of `was`, with each link leading to the page that it led to there. */
export function relinked(was: Since, is: SiteData): SiteData {
  const languages = was.mains?.size ? languagesIn(was) : undefined, links = new Map<SiteData['settings'], Relink | undefined>(), known = new Map([undefined, ...(was.mains?.keys() ?? [])].map((L) => [L, knownTo(was, L)]));
  const link = <T>(entity: string, id: string, v: T, old = id): T => {
    const from = known.get(languages?.get(`${entity}:${old}`)) ?? was;
    if (!links.has(from.settings)) links.set(from.settings, relinker(from, is));
    return links.get(from.settings)?.(entity, v) ?? v;
  };
  const all = <T extends { id: string }>(entity: string, list: T[]) => list.map((v) => link(entity, v.id, v)), each = <T>(entity: string, map: Map<string, T>) => new Map([...map].map(([id, v]) => [id, link(entity, id, v)]));
  return {
    ...is, settings: link('settings', 'site', is.settings), pages: all('page', is.pages), entries: all('entry', is.entries), redirects: is.redirects.map((r) => link('redirect', r.from, r)),
    sections: each('section', is.sections), components: each('component', is.components), forms: each('form', is.forms),
    // A menu that went over from another language is still the object that it was there.
    menus: new Map([...is.menus].map(([id, items]) => [id, link('menu', id, items, [...was.menus].find(([, x]) => x === items)?.[0])])),
  };
}

/** The settings that are the name of something, with its kind; `usual`: what a site shows there without anybody having chosen it. A page is named by its translation group, so each translation counts. */
const NAMES: Record<string, { kind: string; usual?: string }> = { 'header.menu': { kind: 'menu', usual: 'main' }, 'footer.menu': { kind: 'menu', usual: 'footer' }, 'logo.element': { kind: 'element' }, notFoundPage: { kind: 'page' }, 'legal.privacy': { kind: 'page' }, 'legal.terms': { kind: 'page' } };

const isHidden = (html: string) => { const [root] = childEls(parse(html)); return !!root && getAttr(root, 'hidden') !== undefined; };

/** Finds what a name stands for, with 2 for what visitors can open and 1 for the address of a draft. */
function finder(d: SiteData): (name: string) => { is: Named; seen: 1 | 2 } | undefined {
  const live = buildUrlTable(d), all = buildUrlTable(d, { drafts: true });
  const maps: Record<string, Map<string, any>> = { component: d.components, form: d.forms, type: d.types, media: d.media };
  return (name) => {
    const entity = name.slice(0, name.indexOf(':')), id = name.slice(entity.length + 1), found = (is: Named, seen: 1 | 2 = 2) => ({ is, seen });
    switch (entity) {
      case 'link': {
        const path = tryDecode(id, decodeURI) ?? id, hop = live.redirectOf(path), short = live.shortIn(path);
        // Without a redirect the address itself has told which page is meant (UrlTable.near). "/?p=5" with one means that, not the page at "/".
        const open = short ? undefined : live.route(path) ?? (hop && !hop.rule ? live.route(hop.to!) : undefined), r = short ? undefined : open ?? all.route(path);
        return r ? found({ entity: r.kind, id: r.id, title: r.title }, open ? 2 : 1) : hop?.rule && hop.to !== undefined ? found({ entity: 'redirect', id: hop.rule.from }) : undefined;
      }
      case 'element': { const script = [...d.scripts].find(([, s]) => s.elements.includes(id)); return script && found({ entity: 'script', id: script[0] }); }
      case 'menu': { const key = [...d.menus.keys()].find((k) => k.startsWith(`${id}:`)); return key ? found({ entity, id: key }) : undefined; }
      case 'page': { const p = d.pages.find((x) => x.id === id); return p && found({ entity, id, title: p.title }); }
      default: { const x = maps[entity]!.get(id); return x && found({ entity, id, title: x.name ?? x.description }); }
    }
  };
}

/** Whether everything that a name can stand for is in `is` as it was, and stands where it stood. */
const allThere = (was: SiteData, is: SiteData): boolean => samePlaces(was, is, 'status') && sameJson(was.redirects, is.redirects) && sameJson([...was.scripts.values()], [...is.scripts.values()])
  && ([was.media, was.components, was.forms, was.menus] as Map<string, unknown>[]).every((m, i) => { const now = [is.media, is.components, is.forms, is.menus][i]!; return [...m.keys()].every((k) => now.has(k)); });

/**
 * Whatever is in `was` and in `is`, which came out of it, and names something that was there and is there no more, or that visitors can open no more.
 * A page names its sections, also those that left it together with the section, those that are hidden now, and those that are there again. What is
 * written in a language names it when that goes off; what leads to such a page is not named for it.
 */
export function otherwise(was: SiteData, is: SiteData): UsedBy[] {
  const out = new Map<string, UsedBy>();
  const pages = [...is.pages.map((p) => ['page', p] as const), ...is.entries.map((e) => ['entry', e] as const)];
  const lists = new Map([...was.pages.map((p) => [`page:${p.id}`, p.sections] as const), ...was.entries.map((e) => [`entry:${e.id}`, e.sections] as const)]);
  const off = (x: { locale: string }) => was.settings.locales.includes(x.locale) && !is.settings.locales.includes(x.locale);
  const waiting = new Set(pages.flatMap(([entity, x]) => (off(x) ? [`${entity}:${x.id}`] : [])));
  type By = Omit<UsedBy, 'gone' | 'as'>;
  const add = (by: By, gone: Named, as?: UsedBy['as']) => { const x = { ...by, gone, ...(as ? { as } : {}) }, key = useKey(x); out.set(key, { ...x, ...out.get(key) }); };
  const looking = (before: ReturnType<typeof finder>, after: typeof before) => (by: By[], names: string[]) => {
    for (const name of by.length ? new Set(names) : []) {
      const x = before(name), y = x && after(name);
      // Without its redirect "/?p=5" leads to the page at "/", which nobody meant.
      const left = x && !waiting.has(keyOf(x.is)) && (!y || y.seen < x.seen || (y.is.entity !== 'redirect' && !!shortAddress(x.is.id)));
      if (left) for (const b of by) if (keyOf(b) !== keyOf(x.is)) add(b, x.is);
    }
  };
  // Where only words changed nobody has to read all texts of the website for names.
  const look = allThere(was, is) ? undefined : looking(finder(was), finder(is));
  for (const L of was.settings.locales) if (!is.settings.locales.includes(L)) for (const x of writtenIn(is, L)) add(x, { entity: 'settings', id: 'locales' });
  for (const [entity, x] of pages) {
    const by = { entity, id: x.id, title: x.title, ...('type' in x ? { type: x.type } : {}) };
    const had = lists.get(`${entity}:${x.id}`); // none: the page itself came back
    for (const id of had ?? []) {
      const [then, now] = [was.sections.get(id), is.sections.get(id)];
      if (then === undefined || then === now) continue;
      if (now === undefined) add(by, { entity: 'section', id });
      else if (x.sections.includes(id) && isHidden(now) && !isHidden(then)) add(by, { entity: 'section', id }, 'hidden');
    }
    for (const id of had ? x.sections : []) if (!was.sections.has(id)) add(by, { entity: 'section', id }, 'back');
    look?.([by], [...namesOf('fields' in x ? [x.fields, x.seo] : x.seo), ...('parent' in x && x.parent ? [`page:${x.parent}`] : [])]);
  }
  const shows = new Map<string, By[]>();
  for (const [entity, x] of pages) for (const id of x.sections) shows.set(id, [...(shows.get(id) ?? []), { entity, id: x.id, title: x.title, section: id, ...('type' in x ? { type: x.type } : {}) }]);
  for (const [id, html] of is.sections) look?.(shows.get(id) ?? [], namesIn(html));
  for (const [id, c] of is.components) look?.([{ entity: 'component', id, title: c.description }], namesIn(c.html));
  for (const [id, t] of is.types) look?.([{ entity: 'type', id, title: t.name }], [t.card, t.template].flatMap((c) => (c ? [`component:${c}`] : [])));
  for (const [id, f] of is.forms) look?.([{ entity: 'form', id }], f.fields.flatMap((x) => (x.optionsFrom ? [`type:${x.optionsFrom.type}`] : [])));
  for (const [id, items] of is.menus) look?.([{ entity: 'menu', id }], linksOf(items));
  // A whole folder that leads to another one leads to the page of that one too.
  for (const r of is.redirects) if (!r.auto && r.to) look?.([{ entity: 'redirect', id: r.from }], namesIn(r.to.replace(/\/\*$/, '') || '/'));
  for (const [id, text] of textsOf(is.settings)) { const of = NAMES[id]; look?.([{ entity: 'settings', id }], !of ? namesIn(text) : text === of.usual ? [] : of.kind === 'page' ? was.pages.filter((p) => p.group === text).map((p) => `page:${p.id}`) : [`${of.kind}:${text}`]); }
  return [...out.values()];
}
