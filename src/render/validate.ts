// validate: what would go live if the draft were published now. Errors block publish; warnings do not.
// Every issue carries {code, message, fix, where} so agents can repair without guessing.
import { parse as parseDoc } from 'parse5';
import { assertSectionRoot, getAttr, parse } from '../core/html/ops.js';
import { fragmentProblems, vectorsInDocument } from '../core/html/safe.js';
import { classesIn, knownClasses } from '../core/css.js';
import { checkContrast } from '../core/tokens.js';
import { iconExists } from '../core/icons.js';
import { KzError } from '../core/errors.js';
import { textWidth, tryDecode } from '../core/util.js';
import { sampleTexts } from '../core/starter.js';
import { pick } from '../i18n/index.js';
import type { SiteData } from '../core/site.js';
import { fontInfo } from '../core/fonts.js';
import { buildUrlTable, hiddenRoutes, localePrefix, normPath, routesOf, separateFix, serverUse, type AddressHolder, type UrlTable } from '../core/urls.js';
import { KZ_TAGS, textOf } from './expand.js';
import { pagedRoute, renderRoute } from './page.js';
import { shareProblem } from './share.js';
import { iconMediaPath } from '../core/site-icon.js';
import { logoElement } from '../core/scripts.js';
import { wrongTimes } from '../core/hours.js';

/**
 * What an issue is about, for a screen that says it in the words and the language of its reader: message and fix are for agents, they name ids
 * and commands. `at`: the page, entry or menu where it is repaired; for a section, `section` and its number from the top.
 */
export interface IssueData {
  at?: { kind: 'page' | 'entry' | 'menu'; id: string; title?: string; locale?: string; type?: string; section?: string; nr?: number };
  /** Who has the address too. */
  by?: AddressHolder;
  path?: string; from?: string; to?: string; label?: string; file?: string; form?: string; locale?: string; text?: string; time?: string; font?: string; n?: number; mb?: number;
  /** One of the two with the same address is a draft. */
  draft?: boolean;
  /** Not a sample text: the page has nothing on it. */
  empty?: boolean;
}
export interface Issue { code: string; message: string; fix: string; where: string; data?: IssueData }
/** `section`: where a page that was put together showed it. */
type Found = Issue & { section?: string };
export interface ValidateReport { ok: boolean; errors: Issue[]; warnings: Issue[]; checked: { routes: number; sections: number } }

const ERROR_WARNINGS = new Set(['section_missing', 'component_missing', 'form_missing', 'icon_unknown', 'type_unknown', 'image_missing', 'video_missing', 'slot_unknown', 'field_unknown']);
const FIX: Record<string, string> = {
  section_missing: 'Create the section (sections.create) or remove its id from the page (pages.update).',
  component_missing: 'Create the component (components.set) or remove the <kz-component> tag.',
  form_missing: 'Create the form (forms.create) or fix the name attribute.',
  icon_unknown: 'Pick a valid name with icons.list.',
  type_unknown: 'Create the item type (types.set) or fix the "of" attribute.',
  image_missing: 'Upload the file with media.upload or fix the src.',
  video_missing: 'Upload an MP4 (H.264) or WebM file with media.upload or media.uploadChunk, or fix the address.',
  video_no_poster: 'Save the first picture of the video (ffmpeg -i in.mp4 -frames:v 1 poster.webp), upload it and add poster="/media/….webp".',
  video_heavy: 'Make it shorter or smaller, like: ffmpeg -i in.mp4 -an -vf scale=1280:-2 -c:v libx264 -crf 28 -pix_fmt yuv420p -movflags +faststart out.mp4; or put it further down the page.',
  video_no_name: 'Add title="…" or alt="…" to the <kz-video>.',
  motion_unknown: 'Use one of the values in the message, or remove the attribute.',
  motion_twice: 'Move one of the two attributes to an element around it or inside it.',
  motion_pin: 'Write <div data-kz-pin><div class="…"> … </div></div>, with the steps as <li data-kz-step> in one list.',
  slot_unknown: 'Use a slot listed in the agent guide (site.guide).',
  field_unknown: 'Add the field to the item type (types.set) or fix the name.',
};

const SHARE_FORMAT = 'PNG, JPEG, WebP or GIF, best 1200×630 pixels, no SVG';
const SAMPLE_FIX = 'Write the real text of the business (sections.patch, sections.update), or delete the section (sections.delete).';
const CONTENT_TAGS = new Set(['img', 'svg', 'video', 'audio', 'iframe', 'form']);
const clean = (s: string) => s.replace(/\s+/g, ' ').trim();

/** Sample texts (starter.ts) in the elements and alt texts below `node`, without those below `skip`. */
function samplesIn(node: any, skip?: any, out = new Set<string>()): Set<string> {
  if (node === skip) return out;
  const kids: any[] = node.content?.childNodes ?? node.childNodes ?? [];
  if (kids.some((k) => k.nodeName === '#text' && k.value.trim())) for (const x of sampleTexts(clean(textOf(node)))) out.add(x);
  if (node.tagName === 'img') for (const x of sampleTexts(clean(getAttr(node, 'alt') ?? ''))) out.add(x);
  for (const k of kids) if (k.tagName) samplesIn(k, skip, out);
  return out;
}

/** Custom elements below a node; SVG has names with a hyphen of its own (font-face). */
function elementsIn(node: any, out = new Set<string>()): Set<string> {
  for (const el of (node?.content ?? node)?.childNodes ?? []) {
    if (!el.tagName) continue;
    if (el.tagName.includes('-') && !el.tagName.startsWith('kz-') && el.namespaceURI === 'http://www.w3.org/1999/xhtml') out.add(el.tagName);
    elementsIn(el, out);
  }
  return out;
}

const hasContent = (node: any): boolean => (node.childNodes ?? []).some((k: any) => (k.nodeName === '#text' ? !!k.value.trim() : CONTENT_TAGS.has(k.tagName) || hasContent(k)));

const STATIC_PATHS = new Set(['/sitemap.xml', '/robots.txt', '/llms.txt']);

export function linkResolves(d: SiteData, table: UrlTable, href: string): boolean {
  const decoded = tryDecode(href.split('#')[0]!.split('?')[0]!, decodeURI);
  if (decoded === undefined) return false;
  const p = normPath(decoded || '/');
  if (table.route(p) || table.feeds.has(p) || pagedRoute(d, table, p) || table.redirectOf(p) || STATIC_PATHS.has(p) || p.startsWith('/_kz/')) return true;
  const m = /^\/media\/(.+)$/.exec(p);
  return !!m && d.media.has(m[1]!);
}

export function validate(draft: SiteData, opts: { origin: string; now: Date; canTransform: boolean }): ValidateReport {
  // Draft entries do not go live: they are in no list, so they cannot block a publish or add a page to one.
  const d: SiteData = { ...draft, entries: draft.entries.filter((e) => e.status === 'published') };
  const errors: Found[] = [];
  const warnings: Found[] = [];
  const table = buildUrlTable(d);
  const s = d.settings;
  // A language that is off is off: what is stored in it waits until it is on again, and nobody has to repair it before.
  const isOn = (locale: string) => s.locales.includes(locale);
  const pages = d.pages.filter((p) => p.status === 'published' && isOn(p.locale)), entries = d.entries.filter((e) => isOn(e.locale));
  const localeOf = (menu: string) => menu.slice(menu.lastIndexOf(':') + 1);
  const off = new Set([...draft.pages, ...draft.entries].map((x) => x.locale).concat([...d.menus.keys()].map(localeOf)).filter((L) => !isOn(L)));
  const classes = new Set([...knownClasses(), ...classesIn(s.css ?? '')]);
  const defined = new Set([...d.scripts.values()].flatMap((x) => x.elements));
  /** Custom elements that no script defines, once each at the narrowest place: section, component, else page. */
  const undefinedAt = new Set<string>();
  const checkElement = (name: string, where: string) => {
    undefinedAt.add(name);
    warnings.push({ code: 'element_undefined', message: `No script of the site defines <${name}>: browsers show only what is written between its tags.`, fix: 'Fix the name, remove the element, or have an admin add the script that defines it (scripts.set).', where });
  };

  // Home pages and shared addresses.
  if (!table.route('/')) errors.push({ code: 'no_home', message: `No published home page for "${s.defaultLocale}".`, fix: 'Create a page with slug "" in the default locale (pages.create) and publish status.', where: 'pages', data: { locale: s.defaultLocale } });
  const hidden = hiddenRoutes(d);
  const live = new Set(hidden.map(({ route: r }) => `${r.kind}:${r.id}`));
  const shared = (h: (typeof hidden)[number], more = ''): Found => ({
    code: 'duplicate_path', message: `The ${h.route.kind} "${h.route.id}" ("${h.route.title}") cannot be opened: the ${h.by.kind} "${h.by.id}" ("${h.by.title}") has the same address ${h.route.path}.${more}`,
    fix: separateFix(draft, h), where: `${h.route.kind}:${h.route.id}`, data: { path: h.route.path, by: { kind: h.by.kind, id: h.by.id, title: h.by.title }, ...(more ? { draft: true } : {}) },
  });
  errors.push(...hidden.map((h) => shared(h)));
  // With a draft on one side it is no fault of the live site yet.
  warnings.push(...hiddenRoutes(draft, { drafts: true }).filter(({ route: r }) => !live.has(`${r.kind}:${r.id}`)).map((h) => shared(h, ' One of them is a draft: the two cannot be published together.')));
  // From before such addresses were refused: no error, so that the rest of the site can still be published.
  for (const r of routesOf(d)) if (serverUse(r.path)) warnings.push({ code: 'address_reserved', message: `The ${r.kind} "${r.id}" ("${r.title}") has the address ${r.path}, but ${serverUse(r.path)}.`, fix: `Give it another slug: ${r.kind === 'page' ? 'pages' : 'entries'}.update {"id":"${r.id}","slug":"…"}.`, where: `${r.kind}:${r.id}`, data: { path: r.path } });
  // Translation coverage.
  if (s.locales.length > 1) {
    const groups = new Map<string, Set<string>>();
    for (const p of pages) (groups.get(p.group) ?? groups.set(p.group, new Set()).get(p.group)!).add(p.locale);
    for (const [g, ls] of groups) for (const L of s.locales) if (!ls.has(L)) warnings.push({ code: 'translation_missing', message: `Page group "${g}" has no "${L}" version.`, fix: `Create it with pages.translate {"id":"${g}","locale":"${L}"}.`, where: 'page:' + g, data: { locale: L } });
  }

  // Sections used by live pages/entries.
  const used = new Map<string, string>();
  const samples = new Map<string, Set<string>>();
  for (const p of pages) for (const id of p.sections) used.set(id, 'page:' + p.id);
  for (const e of entries) for (const id of e.sections) used.set(id, 'entry:' + e.id);
  for (const id of used.keys()) {
    const html = d.sections.get(id);
    if (html === undefined) continue; // reported by rendering
    const where = 'section:' + id;
    try {
      assertSectionRoot(html, id);
    } catch (e) {
      if (e instanceof KzError) errors.push({ code: e.code, message: e.message, fix: e.fix, where });
    }
    for (const pr of fragmentProblems(html)) errors.push({ ...pr, where });
    checkFragmentRefs(d, html, where, classes, errors, warnings);
    for (const name of elementsIn(parse(html))) if (!defined.has(name)) checkElement(name, where);
    samples.set(id, samplesIn(parse(html)));
    for (const x of samples.get(id)!) warnings.push({ code: 'sample_text', message: `The section still has the sample text "${x}".`, fix: SAMPLE_FIX, where, data: { text: x } });
  }
  for (const [name, c] of d.components) {
    const where = 'component:' + name;
    for (const pr of fragmentProblems(c.html)) errors.push({ ...pr, where });
    checkFragmentRefs(d, c.html, where, classes, errors, warnings);
    for (const name of elementsIn(parse(c.html))) if (!defined.has(name)) checkElement(name, where);
  }

  // Menus.
  for (const [key, items] of d.menus) if (isOn(localeOf(key))) {
    const walk = (list: typeof items) => {
      for (const it of list) {
        if (it.href?.startsWith('/') && !linkResolves(d, table, it.href)) errors.push({ code: 'broken_link', message: `Menu "${key}" links to ${it.href}, which does not exist.`, fix: 'Point the item at an existing page path, or create the page.', where: 'menu:' + key, data: { to: it.href, label: it.label } });
        if (it.children) walk(it.children);
      }
    };
    walk(items);
  }
  // A text in no language of the site is no text for its visitors, and there is no button without one.
  for (const [field, x] of [['header.cta', s.header.cta], ['dock.cta', s.dock.enabled ? s.dock.cta : undefined]] as const) {
    const text = typeof x?.label === 'object' && !pick(x.label, s.defaultLocale, s) && Object.values(x.label).find((v) => v.trim());
    if (text) warnings.push({ code: 'button_language', message: `The button "${text}" (${field}) has no text in a language of the site (${s.locales.join(', ')}), so no page shows it.`, fix: `Write its text in one of them with site.update (patch.${field}.label), or take the button out with null.`, where: `settings.${field}`, data: { text } });
  }
  // Links in the settings. A site may have gone live with one that leads nowhere, before anybody was told: a warning, so that it can still publish.
  const line = s.announcement, shown = line && !(line.until && Date.parse(line.until) <= opts.now.getTime()) && pick(line.text, s.defaultLocale, s);
  for (const [field, name, href] of [
    ['header.cta', 'The button of the header', s.header.cta?.href], ['dock.cta', 'The main button of the dock', s.dock.enabled ? s.dock.cta?.href : undefined],
    ['announcement', 'The announcement', shown ? line.href : undefined], ['business.directionsUrl', 'The way to the business (business.directionsUrl)', s.business.directionsUrl],
  ] as const) if (href?.startsWith('/') && !linkResolves(d, table, href))
    warnings.push({ code: 'broken_link', message: `${name} links to ${href}, which does not exist.`, fix: `Point it at an existing page path with site.update (patch.${field}${field.startsWith('business') ? '' : '.href'}), take it out with null, or create the page.`, where: `settings.${field}`, data: { to: href } });

  // Render every route, and every further page of its lists.
  const todo = table.routes().map((route) => ({ route, n: 1 }));
  for (const { route, n } of todo) {
    const where = `${route.kind}:${route.id}`;
    const res = renderRoute(d, table, route, { origin: opts.origin, canTransform: opts.canTransform, now: opts.now }, n);
    if (n === 1) for (let k = 2; k <= res.pages; k++) todo.push({ route, n: k });
    for (const w of res.warnings) {
      const issue: Found = { code: w.code, message: w.message, fix: FIX[w.code] ?? 'See the message.', where, section: w.section, data: w.data };
      (ERROR_WARNINGS.has(w.code) ? errors : warnings).push(issue);
    }
    for (const v of vectorsInDocument(res.html, { platform: true })) errors.push({ code: 'unsafe_output', message: `Rendered page contains ${v.code} on <${v.tag}>${v.attr ? ` (${v.attr})` : ''}.`, fix: 'Remove the unsafe markup from the section, component or settings.', where });
    const doc = parseDoc(res.html);
    let h1 = 0;
    let bodyEl: any, mainEl: any;
    const visit = (n: any, inMain: boolean, inSection?: string) => {
      for (const el of n.childNodes ?? []) {
        if (!el.tagName) continue;
        const section = getAttr(el, 'data-kz-section') ?? inSection;
        const main = inMain || el.tagName === 'main';
        if (el.tagName === 'body') bodyEl ??= el;
        if (el.tagName === 'main') mainEl ??= el; // the first one: a section may hold another
        if (main && el.tagName === 'h1') h1++;
        if (main && el.tagName === 'img' && getAttr(el, 'alt') === undefined) warnings.push({ code: 'img_no_alt', message: `An image (${getAttr(el, 'src') ?? '?'}) has no alt text.`, fix: 'Add alt="…" describing the image (alt="" for decoration).', where, section, data: { file: getAttr(el, 'src') } });
        if (main && el.tagName === 'a') {
          const href = getAttr(el, 'href') ?? '';
          if (href.startsWith('/') && !href.startsWith('//') && !linkResolves(d, table, href)) errors.push({ code: 'broken_link', message: `Link to ${href} does not resolve.`, fix: 'Point the link at an existing page, or add a redirect (redirects.set).', where, section, data: { to: href, label: clean(textOf(el)).slice(0, 80) } });
        }
        visit(el.tagName === 'template' ? el.content : el, main, section);
      }
    };
    visit(doc, false);
    for (const name of elementsIn(bodyEl)) if (!defined.has(name) && !undefinedAt.has(name)) checkElement(name, where);
    if (n > 1) continue; // heading, title and description are those of page 1
    if (h1 !== 1) warnings.push({ code: 'h1_count', message: `Page has ${h1} <h1> elements.`, fix: 'Use exactly one <h1> per page (the hero heading).', where, data: { n: h1 } });
    const title = /<title>([^<]*)<\/title>/.exec(res.html)?.[1] ?? '';
    const width = textWidth(title);
    if (width > 65) warnings.push({ code: 'title_long', message: `Title is ${width} characters${width > title.length ? ' wide; one of Chinese or Japanese counts as two' : ''}.`, fix: 'Keep titles under 60 characters (seo.set {title}).', where, data: { n: width } });
    if (!/<meta name="description"/.test(res.html)) warnings.push({ code: 'description_missing', message: 'Page has no meta description.', fix: 'Set one with seo.set {description} or site.update {description}.', where });
    const owner = (route.kind === 'page' ? d.pages : d.entries).find((x) => x.id === route.id)!;
    checkShareImage(d, owner.seo.image, where, `seo.set {"${route.kind}":"${route.id}","patch":{"image":"/media/<path>"}}`, warnings);
    if (!/<meta property="og:image"/.test(res.html)) warnings.push({ code: 'share_image_missing', message: `The page ${route.path} has no share picture: apps and social networks show its link without one.`, fix: `Set one for the whole site with site.update {"patch":{"seo":{"image":"/media/<path>"}}}, or for this page with seo.set {image}: ${SHARE_FORMAT}.`, where });
    if (!hasContent(mainEl)) warnings.push({ code: 'sample_text', message: `The page ${route.path} has no content.`, fix: 'Add sections (sections.create {page, html}), or keep the page a draft until it has some (pages.update {"status":"draft"}).', where, data: { empty: true } });
    // Each text once, at the narrowest place: its section, the settings for header and footer, else the page.
    const around = samplesIn(bodyEl, mainEl);
    for (const x of around) warnings.push({ code: 'sample_text', message: `The header or footer still shows the sample text "${x}".`, fix: 'Change it in the settings (site.update: name, tagline, description, footer) or in the menus (menus.set).', where: 'settings', data: { text: x } });
    const known = new Set([...around, ...owner.sections.flatMap((id) => [...(samples.get(id) ?? [])])]);
    const description = /<meta name="description" content="([^"]*)"/.exec(res.html)?.[1] ?? '';
    for (const x of new Set([...samplesIn(mainEl), ...sampleTexts(title), ...sampleTexts(description)])) if (!known.has(x)) warnings.push({ code: 'sample_text', message: `The page still has the sample text "${x}" in its title, description, a component or an entry.`, fix: 'Write the real text of the business (seo.set, pages.update, entries.update, components.set).', where, data: { text: x } });
  }

  for (const role of ['heading', 'body', 'accent'] as const) {
    const id = d.tokens.fonts[role]?.family;
    if (id && !fontInfo(id) && !d.fonts.has(id)) warnings.push({ code: 'font_missing', message: `The font "${id}" (fonts.${role}) is not there: the text shows in a font of the visitor's device.`, fix: 'Choose one from fonts.list with tokens.update, or add its files with fonts.upload.', where: 'tokens', data: { font: id } });
  }
  for (const c of checkContrast(d.tokens)) warnings.push({ code: 'low_contrast', message: `Contrast ${c.pair} is ${c.ratio}:1 (needs ${c.min}:1).`, fix: c.fix, where: 'tokens' });
  for (const r of d.redirects) if (r.to.startsWith('/') && !linkResolves(d, table, r.to) && ![...off].some((L) => `${r.from}/`.startsWith(`${localePrefix(L, s.defaultLocale)}/`))) warnings.push({ code: 'redirect_target_missing', message: `Redirect ${r.from} → ${r.to} points to a path that is not a page.`, fix: 'Fix the target or delete the redirect (redirects.delete).', where: 'redirect:' + r.from, data: { from: r.from, to: r.to } });

  for (const { time, field } of wrongTimes(s.business)) warnings.push({ code: 'invalid_hours', message: `The opening hours have the time "${time}", which no clock shows.`, fix: 'Send the right hours with site.update {"patch":{"business":{"hours":[…]}}}: times from "00:00" to "24:00".', where: `settings.${field}`, data: { time } });
  checkShareImage(d, s.seo.image, 'settings.seo.image', 'site.update {"patch":{"seo":{"image":"/media/<path>"}}}', warnings);
  if (s.logo.element && !logoElement(d)) warnings.push({ code: 'element_undefined', message: `No script of the site defines <${s.logo.element}>, the logo of the header: only its picture is shown.`, fix: 'Have an admin add the script that defines it (scripts.set), or take it out with site.update {"patch":{"logo":{"element":null}}}.', where: 'settings.logo.element' });
  const icon = iconMediaPath(d);
  if (!icon) warnings.push({ code: 'icon_not_set', message: 'The site has no icon: browsers request /favicon.ico and get a 404.', fix: 'Upload a square PNG (512×512) or SVG with media.upload, then site.update {"patch":{"icon":"/media/<path>"}}.', where: 'settings.icon' });
  else if (!d.media.has(icon)) errors.push({ code: 'icon_missing', message: `settings.icon points to /media/${icon}, which does not exist.`, fix: 'Upload the file with media.upload or fix settings.icon.', where: 'settings.icon', data: { file: `/media/${icon}` } });
  if (d.redirects.some((r) => r.from === '/favicon.ico') && icon) warnings.push({ code: 'favicon_redirect', message: 'A redirect for /favicon.ico is no longer needed: settings.icon serves it.', fix: 'Delete it with redirects.delete {"from":"/favicon.ico"}.', where: 'redirect:/favicon.ico' });

  const placeOf = (where: string, section?: string): IssueData['at'] => {
    const kind = where.split(':')[0]!, id = where.slice(kind.length + 1);
    if (kind === 'section') { const owner = used.get(id); return owner ? placeOf(owner, id) : undefined; }
    if (kind === 'menu') return { kind, id: id.slice(0, id.lastIndexOf(':')), locale: localeOf(id) };
    if (kind !== 'page' && kind !== 'entry') return undefined;
    // The group of a translation stands for the page that it began with.
    const x = kind === 'page' ? draft.pages.find((p) => p.id === id) ?? draft.pages.find((p) => p.group === id) : draft.entries.find((e) => e.id === id);
    const nr = x && section ? x.sections.indexOf(section) + 1 : 0;
    return x && { kind, id: x.id, title: x.title, locale: x.locale, ...('type' in x ? { type: x.type } : {}), ...(nr ? { section, nr } : {}) };
  };
  const uniq = (list: Found[], max = Infinity): Issue[] => [...new Map(list.map((i) => [`${i.code}|${i.message}|${i.where}`, i])).values()].slice(0, max).map(({ section, data, ...issue }) => {
    const at = placeOf(issue.where, section);
    return { ...issue, ...(at || data ? { data: { ...(at ? { at } : {}), ...data } } : {}) };
  });
  const errs = uniq(errors);
  return { ok: errs.length === 0, errors: errs, warnings: uniq(warnings, 300), checked: { routes: table.byPath.size, sections: used.size } };
}

/** A chosen share picture that nobody would see: the page takes the next one (share.ts). */
function checkShareImage(d: SiteData, src: string | undefined, where: string, call: string, warnings: Found[]) {
  const why = src && shareProblem(d, src);
  if (why) warnings.push({ code: 'share_image_ignored', message: `The share picture ${src} is not used: ${why}.`, fix: `Choose another one with ${call}: ${SHARE_FORMAT}.`, where, data: { file: src } });
}

function checkFragmentRefs(d: SiteData, html: string, where: string, classes: Set<string>, errors: Found[], warnings: Found[]) {
  const walk = (n: any) => {
    for (const el of n.childNodes ?? []) {
      if (!el.tagName) continue;
      const tag = String(el.tagName);
      if (tag.startsWith('kz-') && !KZ_TAGS.has(tag)) errors.push({ code: 'unknown_tag', message: `<${tag}> is not a Keelzen tag.`, fix: `Use one of: ${[...KZ_TAGS].join(', ')}.`, where });
      if (tag === 'kz-icon' && !iconExists(getAttr(el, 'name') ?? '')) errors.push({ code: 'icon_unknown', message: `No icon "${getAttr(el, 'name')}".`, fix: FIX.icon_unknown!, where });
      for (const c of (getAttr(el, 'class') ?? '').split(/\s+/).filter(Boolean)) {
        if (!classes.has(c)) warnings.push({ code: 'unknown_class', message: `Class "${c}" is not defined by the platform or the site stylesheet.`, fix: 'Use classes from classes.list, or define it with theme.setCss.', where });
      }
      walk(tag === 'template' ? el.content : el);
    }
  };
  walk(parse(html));
  void d;
}
