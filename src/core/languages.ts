// What becomes of a site when its languages change. What is written in one that goes becomes the new main language, or whoever changes them says
// what is to become of it: nothing leaves the site without a word. And where another language is the main one, addresses change with it.
import { sayCall } from './calls.js';
import { fail } from './errors.js';
import type { Remark } from './form-data.js';
import type { Entry, MenuItem, Page, Settings } from './schema.js';
import type { SiteData } from './site.js';
import { buildUrlTable, localePrefix } from './urls.js';
import { byLanguage, relinked, writtenIn, type Named, type Since } from './used-on.js';
import { remade, stableJson } from './util.js';

/** By language that the site does not have (any more): "hide" leaves what is written in it stored, for nobody to see until the site has it again; another language of the site: it is that from now on. */
export type Former = Record<string, string>;
/** `is`: the draft with other languages, in which everything that did not change is the same object, and every link leads to its page. `lost`: languages that go although something is written in them, and nobody said what becomes of it. */
export interface NewLanguages { is: SiteData; moved: { from: string; to: string; what: Named[] }[]; lost: { locale: string; what: Named[] }[] }

const KINDS: [entity: string, words: string][] = [['page', 'pages'], ['entry', 'entries'], ['menu', 'menus'], ['settings', 'texts in the settings'], ['form', 'forms with texts'], ['type', 'item types with texts'], ['media', 'pictures with a text']];
/** How many of each kind, and the first `names` of them: pages: 2 (home "Demo", about "About us"), menus: 1 (main:en). */
export const counted = (what: Named[], names = 0): string => KINDS.flatMap(([entity, words]) => {
  const mine = what.filter((x) => x.entity === entity), some = mine.slice(0, names).map((x) => `${x.id}${x.title ? ` "${x.title}"` : ''}`);
  return mine.length ? [`${words}: ${mine.length}${some.length ? ` (${some.join(', ')}${mine.length > some.length ? ', …' : ''})` : ''}`] : [];
}).join(', ');

/** What becomes of a page, an entry and the texts by language in anything else when languages are others: `moves`, each with the one that it is now. `old`, `main`: the main language before and after. */
function translated(moves: ReadonlyMap<string, string>, old: string, main: string) {
  // What the new language says itself stays, and the text of the former one beside it.
  const text = (all: Record<string, string>) => [...moves].reduce((t, [from, to]) => (t[from]?.trim() && !t[to]?.trim() ? Object.fromEntries(Object.entries(t).flatMap(([L, x]) => (L === to ? [] : [[L === from ? to : L, x]]))) : t), all);
  return {
    text, texts: <T>(v: T): T => (moves.size ? remade(v, (x) => (byLanguage(x) ? text(x) : undefined)) : v),
    listing<T extends Page | Entry>(x: T): T {
      const to = moves.get(x.locale);
      if (to === undefined) return x;
      const [before, after] = [localePrefix(x.locale, old), localePrefix(to, main)], path = 'path' in x ? x.path : undefined;
      return { ...x, locale: to, ...(path?.startsWith(`${before}/`) ? { path: after + path.slice(before.length) } : {}) };
    },
  };
}
/**
 * Versions from before languages became others (`former`), as the site `now` has them: a page that somebody brings back does not go to a language that is no more.
 * `site`: the site `d` of today with the addresses that it had with the languages `then`, called as they were.
 */
export function inToday(now: Settings, former: Former): { language: (L: string) => string; value: (entity: string, v: any) => any; site: (d: SiteData, then: Pick<Settings, 'locales' | 'defaultLocale'>) => SiteData } {
  const end = (L: string, met: string[] = []): string | undefined => (now.locales.includes(L) ? L : !former[L] || met.includes(L) ? undefined : end(former[L], [...met, L]));
  const moves = new Map(Object.keys(former).flatMap((from) => { const to = now.locales.includes(from) ? undefined : end(from); return to ? [[from, to] as const] : []; }));
  const { listing, texts } = translated(moves, now.defaultLocale, now.defaultLocale), of = (L: string) => moves.get(L) ?? L;
  return { language: of, value: (entity, v) => (!moves.size || !v ? v : entity === 'page' || entity === 'entry' ? listing(v) : entity === 'form' || entity === 'type' ? texts(v)
    : entity === 'settings' ? { ...texts(v), locales: [...new Set((v as Settings).locales.map(of))], defaultLocale: of(v.defaultLocale) } : v),
  site: (d, { locales, defaultLocale }) => {
    const names = new Map(locales.flatMap((L) => (locales.includes(of(L)) ? [] : [[of(L), L] as const]))), then = translated(names, now.defaultLocale, defaultLocale);
    return { ...d, settings: { ...d.settings, locales, defaultLocale }, pages: d.pages.map(then.listing), entries: d.entries.map(then.listing) };
  } };
}

/** The pages and entries in `from` that `to` has too. */
export const twins = (d: Pick<SiteData, 'pages' | 'entries'>, from: string, to: string): (Page | Entry)[] =>
  [d.pages, d.entries].flatMap((list: (Page | Entry)[]) => list.filter((x) => x.locale === from && list.some((y) => y.locale === to && y.group === x.group)));

/** What of a menu leads somewhere: not to a page that is there only in a language which the site does not have. */
function leading(d: SiteData): (items: MenuItem[]) => MenuItem[] {
  const table = buildUrlTable(d, { drafts: true }), lost = (href: string) => !!table.unseen?.route(href) && !table.route(href) && !table.redirectOf(href);
  const of = (items: MenuItem[]): MenuItem[] => items.flatMap(({ label, href, children }) => {
    const link = href && !lost(href) ? { href } : {}, below = of(children ?? []);
    return 'href' in link || below.length ? [{ label, ...link, ...(below.length ? { children: below } : {}) }] : [];
  });
  return of;
}

/**
 * The draft `was` with the settings `next`. When the main language goes and the new one has no page or entry yet, the language was wrong from the start: all of the old
 * one becomes the new one. `former` says what becomes of the others, and of a language that is off already.
 */
export function withLanguages(was: Since, next: Settings, former: Former = {}): NewLanguages {
  const old = was.settings.defaultLocale, main = next.defaultLocale, on = (L: string) => next.locales.includes(L);
  const has = (L: string) => [...was.pages, ...was.entries].some((x) => x.locale === L);
  for (const [from, to] of Object.entries(former)) {
    const field = `formerLocales.${from}`;
    if (on(from)) fail('invalid_locales', `"${from}" is in locales, so what is written in it stays as it is.`, 'Name only languages here that are not in locales.', field);
    if (to !== 'hide' && !on(to)) fail('invalid_locales', `"${to}" is not in locales.`, `Send "hide" or one of: ${next.locales.join(', ')}.`, field);
  }
  const moves = new Map(Object.entries(former).filter(([, to]) => to !== 'hide'));
  if (!on(old) && !former[old] && !has(main)) moves.set(old, main);
  const moved = [...moves].map(([from, to]) => ({ from, to, what: writtenIn(was, from) }));
  for (const { from, to, what } of moved) {
    if (!what.length && former[from]) fail('nothing_written', `Nothing is written in "${from}".`, 'pages.list and entries.list say the language of each page and entry.', `formerLocales.${from}`);
    const all = twins(was, from, to), both = all.slice(0, 10).map((x) => ({ entity: 'type' in x ? 'entry' : 'page', id: x.id, title: x.title }));
    if (all.length) fail('translation_exists', `"${from}" cannot become "${to}": of ${all.length} pages and entries there is one in both languages (${both.map((x) => `${x.id} "${x.title}"`).join(', ')}${all.length > both.length ? ', …' : ''}).`,
      `Delete the one of each that is not needed (pages.delete, entries.delete)${was.settings.locales.includes(from) ? `, or send "formerLocales":{"${from}":"hide"}` : ''}.`, `formerLocales.${from}`, { total: all.length, both });
  }

  const { text, texts, listing } = translated(moves, old, main), each = <T>(map: Map<string, T>) => new Map([...map].map(([id, v]) => [id, texts(v)]));
  const menus = new Map(was.menus);
  for (const [key, items] of was.menus) {
    const [name, L] = key.split(':') as [string, string], to = moves.get(L);
    if (to !== undefined && items.length && !menus.get(`${name}:${to}`)?.length) { menus.delete(key); menus.set(`${name}:${to}`, items); }
  }
  // The text of a picture in the main language stands beside those in the others, and is there for whoever has none: a language with the same text has none of its own.
  const media = new Map([...was.media].map(([path, m]) => {
    if (main === old && !moves.size) return [path, m];
    const { [main]: own, ...others } = text({ ...m.alts, ...(m.alt && m.alt !== m.alts?.[main] ? { [old]: m.alt } : {}) }), { alt: _alt, alts: _alts, ...rest } = m;
    const now = { ...rest, ...(own ?? m.alt ? { alt: own ?? m.alt } : {}), ...(Object.keys(others).length ? { alts: others } : {}) };
    return [path, stableJson(now) === stableJson(m) ? m : now];
  }));
  const { mains: _, ...rest } = was;
  const is = relinked(was, { ...rest, settings: texts(next), pages: was.pages.map(listing), entries: was.entries.map(listing), menus, forms: each(was.forms), types: each(was.types), media });
  // Pages without a menu of their own show that of the main language. They go on with it when another one is that, and have none of their own again on the way back.
  const leads = [was, is].map(leading), same = (a: unknown, b: unknown) => stableJson(a) === stableJson(b);
  for (const [key, items] of has(main) ? was.menus : []) {
    const [name, L] = key.split(':') as [string, string], [mine, theirs] = [main, moves.get(L) ?? L].map((x) => `${name}:${x}`) as [string, string], own = was.menus.get(mine), now = is.menus.get(theirs);
    if (mine === theirs || !items.length || !now) continue;
    if (own && L === old && same(items, leads[0]!(own))) is.menus.delete(theirs);
    else if ((own ? same(own, leads[0]!(items)) : L === old) && !same(is.menus.get(mine), leads[1]!(now))) is.menus.set(mine, leads[1]!(now));
  }
  const lost = was.settings.locales.filter((L) => !on(L) && !moves.has(L) && !former[L]).map((locale) => ({ locale, what: writtenIn(is, locale) }));
  return { is, moved: moved.filter((x) => x.what.length), lost: lost.filter((x) => x.what.length) };
}

type Pages = Pick<SiteData, 'pages' | 'entries' | 'settings'>;
const homes = ({ pages }: Pages) => pages.filter((p) => !p.slug && !p.parent);
/**
 * The ways out for a site that has no home page in its main language for visitors to open. `from`: a language in which there is one. `where`: where an owner finds the way:
 * in the settings when the site no longer has that language and all that is written in it can be the main one, else among the pages.
 */
export function noHome(d: Pages): { why: string; fix: string; from?: string; where: 'pages' | 'settings.locales' } {
  const { defaultLocale: main, locales } = d.settings, all = homes(d), draft = all.find((p) => p.locale === main), p = all.find((x) => locales.includes(x.locale)) ?? all[0];
  if (draft) return { why: `"${draft.id}" is a draft`, fix: `Publish it with the rest: pages.update {"id":"${draft.id}","status":"published"}.`, where: 'pages' };
  if (!p) return { why: 'there is none', fix: 'Create a page with slug "" in the default locale (pages.create) and publish status.', where: 'pages' };
  const from = p.locale, off = !locales.includes(from), update = (patch: object, more = {}) => sayCall('site.update', { patch, ...more });
  // What is there in both languages cannot become the other one.
  const becomes = twins(d, from, main).length ? '' : `When the texts are in "${main}" already, ${update(off ? {} : { locales: locales.filter((L) => L !== from) }, { formerLocales: { [from]: main } })} makes all that is marked "${from}" "${main}". Otherwise `;
  return {
    why: `"${p.id}" is in "${from}"${off ? ', which the site does not have' : ''}`, from, where: off && becomes ? 'settings.locales' : 'pages',
    fix: `${becomes}pages.translate {"id":"${p.id}","locale":"${main}"} makes one from it, or ${update({ ...(off ? { locales: [...locales, from] } : {}), defaultLocale: from })} makes "${from}" the main language again.`,
  };
}

/** What to say when languages changed: that everything of one is another one now, and that the main language has no home page any more. */
export const languageRemarks = (was: Pages, { is, moved }: Pick<NewLanguages, 'is' | 'moved'>): Remark[] => {
  const { defaultLocale: main } = is.settings, had = (d: Pages) => homes(d).some((p) => p.locale === d.settings.defaultLocale);
  return [
    ...moved.map(({ from, to, what }) => ({ note: { code: 'language_moved', from, to }, text: `Everything that was written in "${from}" is "${to}" now: ${counted(what)}.` })),
    ...(had(was) && !had(is) ? [{ note: { code: 'home_missing', locale: main }, text: `The site has no home page in "${main}", its main language: ${noHome(is).why}. It cannot be published like that. ${noHome(is).fix}` }] : []),
  ];
};
/** What to say when a change that was taken back took languages away from the site `d`, which had the settings `was`. */
export const hiddenRemarks = (was: Settings, d: SiteData): Remark[] => was.locales.filter((L) => !d.settings.locales.includes(L)).flatMap((locale) => {
  const what = writtenIn(d, locale), { defaultLocale: main } = d.settings;
  const other = twins(d, locale, main).length ? '' : `, or until ${sayCall('site.update', { patch: {}, formerLocales: { [locale]: main } })} makes all of it "${main}"`;
  return what.length ? [{ note: { code: 'language_hidden', locale }, text: `The site no longer has "${locale}", and nobody sees what is written in it until it is in locales again${other}: ${counted(what, 10)}.` }] : [];
});
