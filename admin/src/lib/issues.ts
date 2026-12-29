// What the check of the server found (command validate), in words for a person, each thing once with all the places where it is repaired. As
// with refusals (refused.ts) the server's own words are for agents and stand behind "Details for support" where ours do not say it.
import type { ItemType } from '../screens/shared';
import type { IssueData } from '../../../src/render/validate';
import { areaKey, partOf } from './details';
import { langName, upper } from './langs';
import { idAsWords } from './own';
import { shownAddress } from './redirects';
import { siteHref } from './router';
import type { T } from './refused';

export interface Issue { code: string; message: string; fix: string; where: string; data?: IssueData }
/** `language`: the name of one in a sentence. */
type Say = string | ((d: IssueData, t: T, where: string, language: (locale: string) => string) => string);

/** What a visitor would miss because of how the page is built; whoever built it reads the details. */
const BUILT = ['component_missing', 'icon_unknown', 'type_unknown', 'slot_unknown', 'field_unknown', 'unknown_tag', 'unknown_class', 'element_undefined', 'field_outside_entry', 'list_where_invalid', 'list_per_page_invalid', 'bound_href_unsafe',
  'slot_field_unknown', 'search_no_results', 'tabs_empty', 'tabs_too_many', 'tabs_page_only', 'tabs_section_id', 'form_option_dropped', 'motion_unknown', 'motion_twice', 'motion_pin', 'video_no_poster', 'video_no_name', 'product_missing'];
/** Code in a text that no website may have. */
const CODE = ['script_tag', 'style_tag', 'inline_handler', 'inline_style', 'unsafe_url', 'iframe_srcdoc', 'unsafe_tag', 'meta_refresh', 'unsafe_output', 'invalid_section_root', 'no_root'];
const all = (codes: string[], key: string) => Object.fromEntries(codes.map((c) => [c, key]));

/** By the code of the server; a test holds it against the source. */
export const CHECKED: Record<string, Say> = {
  ...all(BUILT, 'check.built'), ...all(CODE, 'check.code'),
  no_home: ({ locale = '', from }, t, where, language) => (!from ? t('check.noHome') : where === 'pages' ? t('check.homeMissing', { language: language(locale) }) : t('check.homeLanguage')), section_missing: 'sections.missingHint', form_missing: 'check.form', icon_missing: 'check.icon', icon_not_set: 'check.noIcon', favicon_redirect: 'check.favicon',
  duplicate_path: ({ at, by, path = '' }, t) => t('check.twice', { title: at?.title ?? '', other: by?.title ?? '', path }),
  address_reserved: ({ at, path = '' }, t) => t('check.server', { title: at?.title ?? '', path }),
  translation_missing: 'check.translation', translation_draft: 'check.translationDraft',
  sample_text: ({ at, empty, text }, t) => t(empty ? 'check.empty' : at?.section ? 'check.sample' : at ? 'check.samplePage' : 'check.sampleAround', { text: text ?? '' }),
  broken_link: ({ at, to = '', label = '' }, t, where) => (at?.kind === 'menu' ? t('check.menuLink', { label, to: shownAddress(to) }) : where.startsWith('settings.') ? t('check.partLink', { what: t(areaKey(partOf(where.slice(9)))), to: shownAddress(to) }) : t('check.link', { to: shownAddress(to) })),
  not_found_page: 'check.notFoundPage', legal_page: (_, t, where) => t(where.endsWith('.terms') ? 'check.termsPage' : 'check.privacyPage'),
  search_no_results: ({ to = '' }, t, where) => (where.startsWith('settings.') ? t('check.search', { to: shownAddress(to) }) : t('check.built')),
  image_missing: ({ file = '' }, t) => t('check.picture', { file: nameOf(file) }), video_missing: 'check.video', video_heavy: ({ mb = 0 }, t) => t('check.heavy', { mb }),
  h1_count: 'check.heading', share_image_ignored: 'check.shareImage', font_missing: 'check.font', low_contrast: 'check.contrast', invalid_hours: ({ time = '' }, t) => t('check.hours', { time }),
  button_language: ({ text }, t) => t('check.button', { text: text ?? '' }),
  link_gone: ({ to = '' }, t) => t('check.linkGone', { to: shownAddress(to) }),
  redirect_target_missing: ({ from = '', to = '' }, t) => t('check.redirect', { from: shownAddress(from), to: shownAddress(to) }),
  domain_not_mapped: ({ to = '' }, t) => t('check.mainAddress', { to }),
  // The start page and "Search engines" count these; here one line stands for each.
  img_no_alt: 'better.img_no_alt.why', title_long: 'better.title_long.why', description_missing: 'better.description_missing.why', share_image_missing: 'better.share_image_missing.why',
};
const MORE = new Set([...BUILT, ...CODE]);
const nameOf = (file: string) => file.replace(/^\/media\//, '').replace(/\?.*$/, '');

export function wordsOf(x: Issue, t: T, lang: string): string {
  const say = Object.hasOwn(CHECKED, x.code) ? CHECKED[x.code] : undefined;
  return typeof say === 'string' ? t(say) : say?.(x.data ?? {}, t, x.where, (l) => langName(l, lang)) ?? t('check.built');
}

export interface Place { to: string; name: string }
/** `menus`: which of them stand at the top and at the foot. `lang`: the language of the admin. `several`: the website has more than one, and a place says which is its own. */
export interface Around { slug: string; types?: ItemType[]; menus: { top: string; foot: string }; lang: string; several?: boolean }

/** Where somebody repairs it, with the name of the place. Undefined: nowhere in the admin. */
export function placeOf({ where, data }: Pick<Issue, 'where' | 'data'>, { slug, types, menus, lang, several }: Around, t: T): Place | undefined {
  const at = data?.at, in_ = (locale?: string) => (locale && several ? ` · ${upper(langName(locale, lang), lang)}` : '');
  const go = (name: string, ...parts: (string | undefined)[]) => ({ name, to: siteHref(slug, ...parts) });
  if (at?.kind === 'menu') return go(t('common.pair', { label: t('kind.menu'), value: at.id === menus.top ? t('menus.top') : at.id === menus.foot ? t('menus.foot') : idAsWords(at.id) }) + in_(at.locale), 'menus', at.id, at.locale);
  if (at?.kind === 'page') return go((at.nr ? t('check.place', { page: at.title ?? at.id, nr: at.nr }) : at.title ?? at.id) + in_(at.locale), 'pages', at.id, ...(at.section ? ['sections', at.section] : []));
  if (at) {
    const title = at.title ?? at.id, list = go(title + in_(at.locale), 'items', at.type);
    return types?.find((x) => x.id === at.type)?.kind === 'article' ? go(title + in_(at.locale), 'blog', 'edit', at.id) : { ...list, to: `${list.to}?find=${encodeURIComponent(title)}` };
  }
  const [kind = '', part = ''] = where.split(/[:.]/);
  if (kind === 'tokens' || kind === 'component' || part === 'css') return go(t('nav.design'), 'design');
  if (kind === 'settings') return part === 'business' || part === 'announcement' ? go(t('nav.business'), 'business') : part === 'seo' ? go(t('nav.seo'), 'seo') : go(t('nav.settings'), 'settings', part === 'icon' || part === 'logo' ? 'name' : part === 'header' || part === 'dock' ? 'buttons' : part === 'notFoundPage' || part === 'legal' ? 'pages' : part === 'locales' ? 'languages' : part === 'primaryDomain' ? 'address' : undefined);
  if (kind === 'redirect') return go(t('nav.redirects'), 'redirects');
  return kind === 'pages' || kind === 'page' || kind === 'section' ? go(t('nav.pages'), 'pages') : undefined;
}

export interface Noted { code: string; text: string; places: Place[]; details?: string }
/** How many places there are to repair. */
export const spotsOf = (of: Noted[]) => of.reduce((n, x) => n + Math.max(1, x.places.length), 0);
/** Each thing once, with its places in the order in which the server names them. */
export function notesOf(list: Issue[], around: Around, t: T): Noted[] {
  const out = new Map<string, Noted & { said: Set<string> }>();
  for (const x of list) {
    const text = wordsOf(x, t, around.lang), place = placeOf(x, around, t);
    const n = out.get(text) ?? { code: x.code, text, places: [], said: new Set<string>() };
    if (place && !n.places.some((p) => p.to === place.to)) n.places.push(place);
    if (MORE.has(x.code) || !Object.hasOwn(CHECKED, x.code)) n.said.add(`${x.message} ${x.fix} (${x.code}, ${x.where})`);
    out.set(text, n);
  }
  return [...out.values()].map(({ said, ...n }) => ({ ...n, ...(said.size ? { details: [...said].slice(0, 20).join('\n') } : {}) }));
}
