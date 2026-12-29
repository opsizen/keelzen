// How a change reads: what differs in one record, each value by the name that it has on its screen, with the old and the new one. The panel of
// changes, the history and the question before an undo tell it from here. Pure functions; the words come from the i18n tables.
import { postalAddress } from '../../../src/core/address';
import { isContent } from '../../../src/core/settings-scope';
import { loc, type ItemType, type TypeField } from '../screens/shared';
import { changedLines, type Line } from './changes';
import { inShort } from './own';
import { shownAddress } from './redirects';
import { nameOf } from './sections';
import { sectionTexts } from './sectionText';

/** How a value is written: as money, as a number, as opening hours of days, as a picture, by the name of the language or the currency …, or as text. */
export type Shown = 'money' | 'number' | 'text' | 'day' | 'hours' | 'picture' | 'colour' | 'yes' | 'languages' | 'currency' | 'business' | 'mail' | 'lastDay';
/**
 * `key`: its name in the i18n tables. `label`: the name that the site gave it. `field`: of an entry. `locale`: the language, for a text that has one
 * for each. Without values where only an id or a number of the program would stand there: then its name says what changed.
 */
export interface Detail { key?: string; label?: string; field?: string; locale?: string; as: Shown; before?: unknown; after?: unknown }

export type Rec = Record<string, any>;
export const isObject = (v: unknown): v is Rec => typeof v === 'object' && v !== null && !Array.isArray(v);
export const json = (s: string | null | undefined): Rec => { try { const v = JSON.parse(s ?? ''); return v && typeof v === 'object' ? v : {}; } catch { return {}; } };
export const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
/** What a record is called, as a person reads it; undefined for one that has only an id. `body`: its text in a revision. */
export function nameIn(kind: string, id: string, body: string | null | undefined): string | undefined {
  const v = json(body), text = (s: unknown) => (typeof s === 'string' && s ? s : undefined);
  switch (kind) {
    case 'page': case 'entry': return text(v.title);
    case 'type': case 'font': return text(v.name);
    case 'component': case 'script': { const d = text(v.description); return d && inShort(d); }
    case 'redirect': return shownAddress(id);
    case 'media': return id.split('/').at(-1);
    default: return undefined;
  }
}
const at = (s: Rec, path: string) => path.split('.').reduce<any>((v, k) => v?.[k], s);
const under = (path: string, top: string) => path === top || path.startsWith(`${top}.`);

/** Every value of a record by its path; a list counts as one value. */
const leaves = (v: unknown, path = ''): [string, unknown][] => (isObject(v) && Object.keys(v).length ? Object.entries(v).flatMap(([k, x]) => leaves(x, path ? `${path}.${k}` : k)) : [[path, v]]);
/** The paths of the values that differ. */
function differing(a: Rec, b: Rec): string[] {
  const [x, y] = [new Map(leaves(a)), new Map(leaves(b))];
  return [...new Set([...x.keys(), ...y.keys()])].filter((p) => p && !same(x.get(p), y.get(p)) && !(isObject(at(a, p)) && isObject(at(b, p))));
}

/** A value as text; undefined for what no person would read. */
export const plain = (v: unknown): string | number | boolean | undefined => (Array.isArray(v) ? (v.some((x) => typeof x === 'object') ? undefined : v.join(' · ')) : typeof v === 'object' || v === undefined ? undefined : v as string);
/** The old and the new value; of a text that has one for each language those that differ. */
function valuesOf(a: unknown, b: unknown, name: Pick<Detail, 'key' | 'label'>, as?: Shown): Detail[] {
  if (same(a, b)) return [];
  if (as && as !== 'picture' && as !== 'text') return [{ ...name, as, before: a, after: b }];
  if (isObject(a) || isObject(b)) {
    const of = (v: unknown, l: string) => (isObject(v) ? v[l] : v);
    return [...new Set([a, b].flatMap((v) => (isObject(v) ? Object.keys(v) : [])))].filter((l) => !same(of(a, l), of(b, l))).map((locale) => ({ ...name, locale, as: 'text', before: plain(of(a, locale)), after: plain(of(b, locale)) }));
  }
  const kind = typeof (b ?? a);
  if (kind === 'boolean') return !!a === !!b ? [] : [{ ...name, as: 'yes', before: !!a, after: !!b }];
  return [{ ...name, as: as ?? (kind === 'number' ? 'number' : 'text'), before: plain(a), after: plain(b) }];
}

// ---- pages, entries, texts and the look ----
/** Values of pages and records that have a name on their screen. A name stands for everything below it. */
const NAMES: Record<string, string> = {
  title: 'log.title', slug: 'log.address', navTitle: 'pages.navTitle', status: 'log.shown', 'seo.title': 'seo.inTitle', 'seo.description': 'seo.inText', 'seo.image': 'seo.image', 'seo.noindex': 'seo.hidden',
};
const named = (a: Rec, b: Rec): Detail[] => Object.entries(NAMES).flatMap(([path, key]) => {
  const [x, y] = [at(a, path), at(b, path)];
  return path === 'status' ? valuesOf(x && x === 'published', y && y === 'published', { key }) : valuesOf(x, y, { key }, path === 'seo.image' ? 'picture' : undefined);
});

const SHOWN: Partial<Record<TypeField['type'], Shown>> = { money: 'money', number: 'number', image: 'picture', bool: 'yes', date: 'day' };
/** The value of a field as it is written: a choice by its name, and nothing for another entry, of which only the id stands here. */
const fieldValue = (f: TypeField, v: unknown, locale: string) => (f.type === 'ref' ? undefined : f.type === 'select' ? loc(f.options?.find((o) => o.slug === v)?.name, locale) || undefined : v);
function entryDetails(a: Rec, b: Rec, type: ItemType | undefined): Detail[] {
  // One that has an address of its own is found there, whatever its short name is.
  const top = (e: Rec) => ({ title: e.title, status: e.status, slug: e.path ?? e.slug });
  const out: Detail[] = named(top(a), top(b));
  for (const f of type?.fields ?? []) {
    const [x, y] = [a.fields?.[f.name], b.fields?.[f.name]];
    if (!same(x, y)) out.push(...(f.type === 'richtext' ? textDetails(String(x ?? ''), String(y ?? ''), { label: f.label }) : [{ label: f.label, field: f.name, as: SHOWN[f.type] ?? 'text', before: fieldValue(f, x, a.locale), after: fieldValue(f, y, b.locale) }]));
  }
  if (!same(a.date, b.date)) out.push({ key: 'log.date', as: 'day', before: a.date, after: b.date });
  // The day of the last change, where somebody has set it. That it goes is told only when nothing else changed: other words take it away.
  if (!same(a.changedAt, b.changedAt) && (b.changedAt || !out.length)) out.push({ key: 'log.changedAt', as: 'day', before: a.changedAt, after: b.changedAt });
  if (!same(a.order, b.order) && !out.length) out.push({ key: 'log.order', as: 'text' });
  // An import gives this back to an article that came here before, and changes nothing else in it.
  if (!same(a.guid, b.guid) && !out.length) out.push({ key: 'log.guid', as: 'text' });
  return [...out, ...named({ seo: a.seo }, { seo: b.seo })];
}

/** The texts that differ, each beside the one it replaces, and the pictures as pictures; addresses and descriptions only when nothing else changed. */
function textDetails(before: string, after: string, name: Pick<Detail, 'key' | 'label'>): Detail[] {
  const lines = changedLines(before, after);
  const pairs = (want: (l: Line) => boolean, as: 'text' | 'picture', max: number): Detail[] => {
    const [a, b] = [lines.before, lines.after].map((l) => (l ?? []).filter(want).map((x) => x.text)) as [string[], string[]];
    const list = as === 'picture' || a.length === b.length ? Array.from({ length: Math.max(a.length, b.length) }, (_, i) => [a[i], b[i]]) : [[a.join(' · '), b.join(' · ')]];
    return list.filter(([x, y]) => x !== y).slice(0, max).map(([x, y]) => ({ as, before: x || undefined, after: y || undefined }));
  };
  const beside = (l: Line) => l.kind === 'href' || l.kind === 'alt';
  const out = [...pairs((l) => !beside(l) && l.kind !== 'picture', 'text', 4), ...pairs((l) => l.kind === 'picture', 'picture', 3)];
  return (out.length ? out : pairs(beside, 'text', 4)).map((d, i) => ({ ...(i ? {} : name), ...d }));
}
/** What a section is called on its page, also one that is gone. */
export const sectionName = (html: string | null | undefined): string | undefined => (html ? nameOf(sectionTexts(html)) : undefined);

/** An id like "playfair-display" as the name of the font. */
const fontName = (id: unknown) => (typeof id === 'string' ? id.split('-').map((w) => w.slice(0, 1).toUpperCase() + w.slice(1)).join(' ') : undefined);
/** The colours, the names of the fonts, and of the rest only what it is about. */
function lookDetails(a: Rec, b: Rec): Detail[] {
  const differ = (part: string) => [...new Set([...Object.keys(a[part] ?? {}), ...Object.keys(b[part] ?? {})])].filter((k) => !same(a[part]?.[k], b[part]?.[k]));
  return [
    ...differ('colors').map((role): Detail => ({ key: `design.color.${role}`, as: 'colour', before: a.colors?.[role], after: b.colors?.[role] })),
    ...['heading', 'body'].filter((f) => !same(a.fonts?.[f]?.family, b.fonts?.[f]?.family)).map((f): Detail => ({ key: `hist.font.${f}`, as: 'text', before: fontName(a.fonts?.[f]?.family), after: fontName(b.fonts?.[f]?.family) })),
    ...['button', 'card', 'input'].filter((x) => differ('shape').includes(x)).map((x): Detail => ({ key: `design.shape.${x}`, as: 'text' })),
    ...(differ('space').length ? [{ key: 'design.air', as: 'text' } as const] : []),
  ];
}

type Item = { label?: unknown; href?: string; children?: Item[] };
/** The entries of a menu or the fields of a form in one line, in each language that they have; with their addresses when the names are the same. */
function listed(a: Item[], b: Item[]): Detail[] {
  const labels = (list: Item[]): unknown[] => list.flatMap((x) => [x.label, ...labels(x.children ?? [])]);
  const locales = [...new Set([...labels(a), ...labels(b)].flatMap((l) => (isObject(l) ? Object.keys(l) : [])))];
  const line = (list: Item[], locale: string | undefined, more: boolean): string =>
    list.flatMap((x) => [String((isObject(x.label) ? x.label[locale!] ?? Object.values(x.label)[0] : x.label) ?? '') + (more && x.href ? ` (${x.href})` : ''), ...(x.children?.length ? [line(x.children, locale, more)] : [])]).join(' · ');
  const by = (more: boolean) => (locales.length ? locales : [undefined]).flatMap((locale): Detail[] => { const [x, y] = [line(a, locale, more), line(b, locale, more)]; return x === y ? [] : [{ as: 'text', locale, before: x, after: y }]; });
  const names = by(false);
  return names.length ? names : by(true);
}

/** What differs in a record that is not the settings. `before`, `after`: its text in the revisions; null: it was not there. */
export function detailsOf(kind: string, before: string | null | undefined, after: string | null | undefined, type?: ItemType): Detail[] {
  const [a, b] = [json(before), json(after)], there = before != null && after != null;
  if (kind === 'media') return [...(b.path && /^image/.test(b.mime) ? [{ as: 'picture' as const, after: `/media/${b.path}` }] : []), ...(there ? [...valuesOf(a.alt, b.alt, { key: 'pic.alt' }), ...valuesOf(a.alts ?? {}, b.alts ?? {}, { key: 'pic.alt' })] : [])];
  if (kind === 'redirect') return after == null ? [] : b.to ? [{ key: 'redirects.to', as: 'text', before: a.to ? shownAddress(a.to) : undefined, after: shownAddress(b.to) }] : [{ key: 'redirects.gone', as: 'text' }];
  if (!there) return [];
  switch (kind) {
    case 'page': return [...named(a, b), ...(same(a.parent, b.parent) ? [] : [{ key: 'pages.parent', as: 'text' } as const])];
    case 'entry': return entryDetails(a, b, type);
    case 'section': return textDetails(before, after, { key: 'area.section' });
    case 'tokens': return lookDetails(a, b);
    case 'menu': return listed(Object.values(a), Object.values(b));
    case 'form': return [...listed(a.fields ?? [], b.fields ?? []), ...valuesOf(a.submitLabel, b.submitLabel, { key: 'forms.button' }), ...valuesOf(a.success, b.success, { key: 'forms.success' }), ...valuesOf(a.failure, b.failure, { key: 'forms.failure' }), ...valuesOf(a.notify?.to, b.notify?.to, { key: 'mail.to' })];
    default: return [];
  }
}

/** What a whole record other than a section holds that a person knows, for one that comes or goes. Its name is said already. */
export const factsOf = (kind: string, body: string, type?: ItemType): Detail[] =>
  detailsOf(kind, '{}', body, type).flatMap(({ before: _, ...d }) => (d.key === 'log.title' || d.after === undefined || d.after === null || d.after === '' ? [] : [d]));
/** What somebody wrote as code: the HTML of a section or a shared part, a script, the stylesheet. Undefined for every other record. */
export const codeIn = (kind: string, body: string | null): string | undefined => (kind === 'section' ? body ?? '' : kind === 'component' ? json(body).html : kind === 'script' ? json(body).code : kind === 'theme' ? json(body).css : undefined);

// ---- the settings ----
/** A value: where it stands, its name beside that of its part, how it is written, and what is read of it. 'id': only its name is told. */
type Value = [path: string, key?: string, as?: Shown | 'id', read?: (v: any, settings: Rec) => unknown];
/**
 * The settings are one record for the server, and many things for a person. Each part has a name (`name`, else area.<part>), holds the settings
 * under some paths, the longest of all parts counts, and shows these values. A new setting gets its place here; the test names one that has none.
 */
const PARTS: Record<string, { name?: string; holds: string[]; shows?: Value[] }> = {
  hours: { holds: ['business.hours', 'business.hoursUnlisted'], shows: [['business', undefined, 'hours', (b) => ({ hours: b?.hours, hoursUnlisted: b?.hoursUnlisted })]] },
  line: { holds: ['announcement'], shows: [['announcement.text'], ['announcement.href', 'business.link'], ['announcement.until', 'business.lastDay', 'lastDay']] },
  phone: { holds: ['business.phone', 'business.phoneDisplay'], shows: [['business.phone'], ['business.phoneDisplay', 'business.phoneDisplay']] },
  email: { holds: ['business.email'], shows: [['business.email']] },
  address: { holds: ['business.address'], shows: [['business.address', undefined, 'text', (x, s) => x && postalAddress(x, s.defaultLocale)], ['business.address.country', 'business.country']] },
  directions: { name: 'business.directionsUrl', holds: ['business.directionsUrl'], shows: [['business.directionsUrl']] },
  map: { name: 'business.mapEmbed', holds: ['business.mapEmbed'], shows: [['business.mapEmbed']] },
  place: { holds: ['business.geo'], shows: [['business.geo', undefined, 'text', (g) => g && `${g.lat}, ${g.lng}`]] },
  kind: { name: 'business.type', holds: ['business.type'], shows: [['business.type', undefined, 'business']] },
  legalName: { holds: ['business.legalName'], shows: [['business.legalName']] },
  priceRange: { holds: ['business.priceRange'], shows: [['business.priceRange']] },
  profiles: { name: 'settings.profiles', holds: ['business.sameAs'], shows: [['business.sameAs']] },
  name: { holds: ['name'], shows: [['name']] },
  tagline: { name: 'settings.tagline', holds: ['tagline'], shows: [['tagline']] },
  logo: { holds: ['logo'], shows: [['logo.src', undefined, 'picture'], ['logo.element', 'area.script', 'id'], ['logo.text', 'business.text'], ['logo.alt', 'settings.logoAlt']] },
  icon: { name: 'settings.icon', holds: ['icon'], shows: [['icon', undefined, 'picture']] },
  languages: { name: 'settings.locales', holds: ['locales', 'defaultLocale'], shows: [['locales', undefined, 'languages'], ['defaultLocale', 'settings.defaultLocale', 'languages']] },
  currency: { name: 'settings.currency', holds: ['currency'], shows: [['currency', undefined, 'currency']] },
  timezone: { name: 'settings.timezone', holds: ['timezone'], shows: [['timezone']] },
  header: { holds: ['header'], shows: [['header.menu', 'area.menu', 'id'], ['header.sticky', 'area.sticky']] },
  button: { holds: ['header.cta', 'header.ctaOnMobile'], shows: [['header.cta.label'], ['header.cta.href', 'business.link'], ['header.cta.icon', 'area.icon', 'id'], ['header.ctaOnMobile', 'area.onPhones']] },
  search: { name: 'settings.search', holds: ['header.search'], shows: [['header.search']] },
  dock: { holds: ['dock'], shows: [['dock.enabled'], ['dock.call', 'area.dockCall'], ['dock.cta.label', 'area.dockButton'], ['dock.cta.href', 'business.link'], ['dock.cta.icon', 'area.icon', 'id']] },
  footer: { name: 'settings.group.footer', holds: ['footer'], shows: [['footer.menu', 'area.menu', 'id'], ['footer.text', 'business.text'], ['footer.note', 'settings.closingLine']] },
  home: { holds: ['home'] },
  notFound: { name: 'settings.notFound', holds: ['notFound', 'notFoundPage'], shows: [['notFoundPage', 'settings.notFoundPage', 'id'], ['notFound.title', 'settings.notFoundTitle'], ['notFound.text', 'settings.notFoundText'], ['notFound.button', 'settings.notFoundButton']] },
  gone: { name: 'settings.gone', holds: ['gone'], shows: [['gone.title', 'settings.notFoundTitle'], ['gone.text', 'settings.notFoundText']] },
  legal: { name: 'settings.legal', holds: ['legal'], shows: [['legal.privacy', 'settings.privacyPage', 'id'], ['legal.terms', 'settings.termsPage', 'id']] },
  transitions: { name: 'settings.pageTransitions', holds: ['pageTransitions'], shows: [['pageTransitions']] },
  domain: { name: 'settings.domain', holds: ['primaryDomain', 'redirectToPrimary', 'trailingSlash'], shows: [['primaryDomain'], ['redirectToPrimary', 'settings.redirect'], ['trailingSlash', 'settings.slash']] },
  seo: { name: 'nav.seo', holds: ['seo', 'description'], shows: [['description', 'seo.textAll'], ['seo.titleTemplate', 'seo.titleTemplate'], ['seo.image', 'seo.image', 'picture'], ['seo.noindex', 'seo.hidden'], ['seo.verification', 'seo.codes', 'id']] },
  mail: { name: 'mail.title', holds: ['notifications'], shows: [['notifications.provider', 'mail.via', 'mail'], ['notifications.from', 'mail.from'], ['notifications.to', 'mail.to']] },
  theme: { holds: ['css'] },
};
/** The key of the name of a part of the settings, or of another kind of record. */
export const areaKey = (area = 'settings') => PARTS[area]?.name ?? `area.${area}`;
const HOLDS = Object.entries(PARTS).flatMap(([part, x]) => x.holds.map((path) => [path, part] as const)).sort(([a], [b]) => b.length - a.length);
/** The name of their part says it all. */
const SILENT = new Set(['css', 'home']);
export const partOf = (path: string) => HOLDS.find(([top]) => under(path, top))?.[1] ?? 'settings';

/** The merge patch that gives the settings the values of `to` at these paths; null takes one away. What was not there at all goes as a whole. */
function patchTo(to: Rec, paths: string[]): Rec {
  const out: Rec = {};
  for (const path of paths.filter((p) => !paths.some((q) => p !== q && under(p, q)))) {
    const keys = path.split('.'), top = HOLDS.find(([x]) => under(path, x))?.[0].split('.').length ?? 1;
    while (keys.length > top && at(to, keys.slice(0, -1).join('.')) === undefined) keys.pop();
    const last = keys.pop()!;
    keys.reduce((v, k) => (v[k] ??= {}), out)[last] = at(to, [...keys, last].join('.')) ?? null;
  }
  return out;
}

/** What one part of the settings holds, to tell whether two of them are the same. */
export const partText = (settings: Rec, part: string) => JSON.stringify(leaves(settings).filter(([path]) => partOf(path) === part).sort(([a], [b]) => (a < b ? -1 : 1)));
/** One part that differs. `patch`: brings the values of `was` back; `again`: those of `is`. */
export interface Part { area: string; details: Detail[]; needs: 'content' | 'design' | 'admin'; patch: Rec; again: Rec }
/** Every part that differs, so that together they are the whole difference. What has no name of its own stands in "settings", which says so. */
export function partsOf(was: Rec, is: Rec): Part[] {
  const all = differing(was, is);
  return ['settings', ...Object.keys(PARTS)].flatMap((area): Part[] => {
    const mine = all.filter((p) => partOf(p) === area), shows = PARTS[area]?.shows ?? [];
    if (!mine.length) return [];
    const known = shows.flatMap(([path, key, as, read = (v) => v]): Detail[] => { const [a, b] = [read(at(was, path), was), read(at(is, path), is)]; return as === 'id' ? (same(a, b) ? [] : [{ key, as: 'text' }]) : valuesOf(a, b, { key }, as); });
    const others = mine.some((p) => !shows.some(([path]) => under(p, path) || under(path, p)) && !SILENT.has(p)) ? [{ key: 'log.noField', as: 'text' } as const] : [];
    const setting = (p: string) => p.split('.').slice(0, p.startsWith('business.') ? 2 : 1).join('.');
    return [{ area, details: [...known, ...others], needs: area === 'mail' ? 'admin' : mine.every((p) => isContent(setting(p))) ? 'content' : 'design', patch: patchTo(was, mine), again: patchTo(is, mine) }];
  });
}
/** The settings that such a patch changes, as `ifUnchanged` of batch names them. */
export const settingsIn = (patch: Rec): string[] => leaves(patch).map(([path]) => `settings:${path}`);
/** The command that saves such a patch. */
export function saves(patch: Rec): [command: string, input: Rec] {
  if ('css' in patch) return ['theme.setCss', { css: patch.css ?? '' }];
  if ('notifications' in patch) return ['notifications.set', patch.notifications ?? { provider: 'none', from: null, to: null }];
  return ['site.update', { patch }];
}
