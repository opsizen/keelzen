// Where a site uses what it has: the pages that show the entries of an item type, read from their sections with the components, cards and forms
// that they name; and whatever names a record that is about to go away.
import { childEls, getAttr, parse } from './html/ops.js';
import type { MenuItem } from './schema.js';
import type { SiteData } from './site.js';
import { buildUrlTable } from './urls.js';
import { tryDecode } from './util.js';

/** A page, or the page of an entry, with those of its sections that show the type. `path` is null when it has no address; `form`: only a form there offers the entries. */
export interface ShownOn { kind: 'page' | 'entry'; id: string; title: string; locale: string; status: 'published' | 'draft'; path: string | null; sections: string[]; form?: true }

const TAG = /<kz-(slot|component|form)\b((?:"[^"]*"|'[^']*'|[^>"'])*)>/gi;
function attrOf(attrs: string, name: string): string | undefined {
  const m = new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'>]+))`, 'i').exec(attrs);
  return m ? m[1] ?? m[2] ?? m[3] : undefined;
}

/** The item types whose entries a fragment shows: true when it lists them, itself or in its components and cards, false when they are only the choices of a form. */
function typesIn(d: SiteData, html: string): Map<string, boolean> {
  const types = new Map<string, boolean>();
  const components = new Set<string>();
  const read = (part: string) => {
    for (const [, tag, attrs] of part.replace(/<!--[\s\S]*?-->/g, '').matchAll(TAG)) {
      const name = attrOf(attrs!, 'name') ?? '';
      if (/^form$/i.test(tag!)) for (const f of d.forms.get(name)?.fields ?? []) { if (f.optionsFrom) types.set(f.optionsFrom.type, types.get(f.optionsFrom.type) ?? false); }
      if (/^component$/i.test(tag!)) components.add(name);
      if (!/^slot$/i.test(tag!) || name !== 'list') continue;
      const of = attrOf(attrs!, 'of') ?? '';
      types.set(of, true);
      components.add(attrOf(attrs!, 'card') ?? d.types.get(of)?.card ?? '');
    }
  };
  read(html);
  for (const name of components) read(d.components.get(name)?.html ?? ''); // grows while it runs
  return types;
}

/** For each item type the pages whose sections show its entries, drafts included: first those that list them, then those where a form offers them. */
export function typesOnPages(d: SiteData): Map<string, ShownOn[]> {
  const table = buildUrlTable(d, { drafts: true });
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

const FILE = /\/media\/(?!_v\/)([^"'\\\s)?#<>,]+)/g, LINK = /\shref\s*=\s*(?:"(\/[^"]*)"|'(\/[^']*)')/gi, ELEMENT = /<([a-z][a-z0-9]*-[a-z0-9-]*)/g;
/** What a text names: "component:<name>", "form:<id>", "type:<id>", "media:<path>", "element:<name>", "link:<address>". */
function namesIn(text: string): string[] {
  const html = text.replace(/<!--[\s\S]*?-->/g, '');
  return [
    ...[...html.matchAll(TAG)].flatMap(([, tag, attrs]) => {
      const of = (attr: string, kind: string) => { const v = attrOf(attrs!, attr); return v ? [`${kind}:${v}`] : []; };
      return /^slot$/i.test(tag!) ? [...of('of', 'type'), ...of('card', 'component')] : of('name', tag!.toLowerCase());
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

/** The settings that are the name of something, with its kind; `usual`: what a site shows there without anybody having chosen it. */
const NAMES: Record<string, { kind: string; usual?: string }> = { 'header.menu': { kind: 'menu', usual: 'main' }, 'footer.menu': { kind: 'menu', usual: 'footer' }, 'logo.element': { kind: 'element' } };

const isHidden = (html: string) => { const [root] = childEls(parse(html)); return !!root && getAttr(root, 'hidden') !== undefined; };

/** Finds what a name stands for, with 2 for what visitors can open and 1 for the address of a draft. */
function finder(d: SiteData): (name: string) => { is: Named; seen: 1 | 2 } | undefined {
  const live = buildUrlTable(d), all = buildUrlTable(d, { drafts: true });
  const maps: Record<string, Map<string, any>> = { component: d.components, form: d.forms, type: d.types, media: d.media };
  return (name) => {
    const entity = name.slice(0, name.indexOf(':')), id = name.slice(entity.length + 1), found = (is: Named, seen: 1 | 2 = 2) => ({ is, seen });
    switch (entity) {
      case 'link': {
        const path = tryDecode(id, decodeURI) ?? id, r = live.route(path) ?? all.route(path), to = live.redirectOf(path);
        return r ? found({ entity: r.kind, id: r.id, title: r.title }, live.route(path) ? 2 : 1) : to && found({ entity: 'redirect', id: to.from });
      }
      case 'element': { const script = [...d.scripts].find(([, s]) => s.elements.includes(id)); return script && found({ entity: 'script', id: script[0] }); }
      case 'menu': { const key = [...d.menus.keys()].find((k) => k.startsWith(`${id}:`)); return key ? found({ entity, id: key }) : undefined; }
      case 'page': { const p = d.pages.find((x) => x.id === id); return p && found({ entity, id, title: p.title }); }
      default: { const x = maps[entity]!.get(id); return x && found({ entity, id, title: x.name ?? x.description }); }
    }
  };
}

/**
 * Whatever is in `was` and in `is`, which came out of it, and names something that was there and is there no more, or that visitors can open no more.
 * A page names its sections, also those that left it together with the section, those that are hidden now, and those that are there again; and its
 * language when that goes off: what leads to such a page is not named for it.
 */
export function otherwise(was: SiteData, is: SiteData): UsedBy[] {
  const before = finder(was), after = finder(is), out = new Map<string, UsedBy>();
  const pages = [...is.pages.map((p) => ['page', p] as const), ...is.entries.map((e) => ['entry', e] as const)];
  const lists = new Map([...was.pages.map((p) => [`page:${p.id}`, p.sections] as const), ...was.entries.map((e) => [`entry:${e.id}`, e.sections] as const)]);
  const off = (x: { locale: string }) => was.settings.locales.includes(x.locale) && !is.settings.locales.includes(x.locale);
  const waiting = new Set(pages.flatMap(([entity, x]) => (off(x) ? [`${entity}:${x.id}`] : [])));
  type By = Omit<UsedBy, 'gone' | 'as'>;
  const add = (by: By, gone: Named, as?: UsedBy['as']) => { const x = { ...by, gone, ...(as ? { as } : {}) }, key = useKey(x); out.set(key, { ...x, ...out.get(key) }); };
  const look = (by: By[], names: string[]) => {
    for (const name of by.length ? new Set(names) : []) {
      const x = before(name), left = x && !waiting.has(keyOf(x.is)) && (after(name)?.seen ?? 0) < x.seen;
      if (left) for (const b of by) if (keyOf(b) !== keyOf(x.is)) add(b, x.is);
    }
  };
  for (const [entity, x] of pages) {
    const by = { entity, id: x.id, title: x.title, ...('type' in x ? { type: x.type } : {}) };
    if (off(x)) add(by, { entity: 'settings', id: 'locales' });
    const had = lists.get(`${entity}:${x.id}`); // none: the page itself came back
    for (const id of had ?? []) {
      const [then, now] = [was.sections.get(id), is.sections.get(id)];
      if (then === undefined || then === now) continue;
      if (now === undefined) add(by, { entity: 'section', id });
      else if (x.sections.includes(id) && isHidden(now) && !isHidden(then)) add(by, { entity: 'section', id }, 'hidden');
    }
    for (const id of had ? x.sections : []) if (!was.sections.has(id)) add(by, { entity: 'section', id }, 'back');
    look([by], [...namesOf('fields' in x ? [x.fields, x.seo] : x.seo), ...('parent' in x && x.parent ? [`page:${x.parent}`] : [])]);
  }
  const shows = new Map<string, By[]>();
  for (const [entity, x] of pages) for (const id of x.sections) shows.set(id, [...(shows.get(id) ?? []), { entity, id: x.id, title: x.title, section: id, ...('type' in x ? { type: x.type } : {}) }]);
  for (const [id, html] of is.sections) look(shows.get(id) ?? [], namesIn(html));
  for (const [id, c] of is.components) look([{ entity: 'component', id, title: c.description }], namesIn(c.html));
  for (const [id, t] of is.types) look([{ entity: 'type', id, title: t.name }], [t.card, t.template].flatMap((c) => (c ? [`component:${c}`] : [])));
  for (const [id, f] of is.forms) look([{ entity: 'form', id }], f.fields.flatMap((x) => (x.optionsFrom ? [`type:${x.optionsFrom.type}`] : [])));
  for (const [id, items] of is.menus) look([{ entity: 'menu', id }], linksOf(items));
  for (const r of is.redirects) if (!r.auto) look([{ entity: 'redirect', id: r.from }], namesIn(r.to));
  for (const [id, text] of textsOf(is.settings)) { const of = NAMES[id]; look([{ entity: 'settings', id }], !of ? namesIn(text) : text === of.usual ? [] : [`${of.kind}:${text}`]); }
  return [...out.values()];
}
