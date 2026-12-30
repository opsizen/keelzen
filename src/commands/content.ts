// Content commands: pages (per locale, linked translations), HTML sections (path-based ops), menus, redirects, SEO.
// Forms, leads and notifications live in leads.ts.
import { z } from 'zod';
import { define, o, type RunCtx } from './registry.js';
import { sayCall } from '../core/calls.js';
import { MenuItemSchema, SeoSchema, idStr, localeStr, safeHref, slugStr, type Page, type Seo } from '../core/schema.js';
import { applyOps, assertSectionRoot, childEls, getAttr, outline, parse, sectionCopy, titleIn, type Op } from '../core/html/ops.js';
import { fragmentProblems } from '../core/html/safe.js';
import { ownAddress } from '../core/domain.js';
import { fail, KzError } from '../core/errors.js';
import { localHost, mappedDomains, withoutRemoved } from '../core/origin.js';
import { sha256Hex } from '../core/sha256.js';
import { addressFor, freeName, mergePatch } from '../core/util.js';
import { buildUrlTable, formerPath, inLoop, isBack, isNotFoundPage, localePrefix, normPath, redirectStart, safePath, serverAnswers, serverUse } from '../core/urls.js';
import { usesLost } from '../core/undo.js';
import { showsSearch } from '../core/used-on.js';
import { EXAMPLES } from '../core/starter.js';
import { importedFrom } from '../import/memory.js';
import { readCfConfig } from '../deploy/cloudflare/config.js';

const statusEnum = z.enum(['draft', 'published']);

function siteLocale(ctx: RunCtx, locale?: string): string {
  const s = ctx.site.settings();
  const L = locale ?? s.defaultLocale;
  if (!s.locales.includes(L)) fail('locale_not_enabled', `Locale "${L}" is not enabled for this site (${s.locales.join(', ')}).`, `Add it first: ${sayCall('site.update', { patch: { locales: [...s.locales, L] } })}.`, 'locale');
  return L;
}

function mustPage(ctx: RunCtx, id: string): Page {
  const p = ctx.site.page(id);
  if (!p) fail('page_not_found', `No page "${id}".`, 'List pages with pages.list.', 'id');
  return p!;
}

/** An id for a new page that nobody chose. A page that moved keeps its id, so the one made of a free slug can be taken. */
const freeId = (ctx: RunCtx, base: string, suffix = '') => freeName(base, (id) => !!ctx.site.page(id), { suffix });

/** Whether a new page with this slug would get an address that a page, an entry or the server has. */
function slugTaken(ctx: RunCtx, locale: string, parent: string | undefined): (slug: string) => boolean {
  const table = ctx.site.addresses();
  const above = parent ? table.pathOf('page', parent) ?? '' : localePrefix(locale, ctx.site.settings().defaultLocale);
  return (slug) => { const at = normPath(`${above}/${slug}`); return !!table.route(at) || !!serverUse(at); };
}

/** A page that is about to be written with a parent: the parent exists and is not below the page itself. */
function checkParent(ctx: RunCtx, id: string, parent: string): void {
  if (parent === id) fail('invalid_parent', 'A page cannot be its own parent.', 'Pick another parent.', 'parent');
  mustPage(ctx, parent);
  const parents = new Map(ctx.site.pages().map((p) => [p.id, p.parent])).set(id, parent);
  if (inLoop(id, (x) => parents.get(x))) fail('invalid_parent', `Page "${parent}" is below page "${id}", so it cannot be its parent.`, `Pick another parent, or move "${parent}" first.`, 'parent');
}

/** What the schema of `seo` lets through and no page can use. Only what is `sent` is checked; `at`: the input that holds it. */
export function checkSeo(seo: Seo, sent: object, at: 'seo' | 'patch'): Seo {
  if ('schema' in sent) for (const b of seo.schema ?? []) if (typeof b['@type'] !== 'string') fail('invalid_schema', 'Every schema block needs "@type".', 'Add "@type", e.g. "Service" or "Offer".', `${at}.schema`);
  if ('image' in sent && seo.image && !/^(\/media\/|https:\/\/)/.test(seo.image)) fail('invalid_image', 'seo.image must be /media/… or an https URL.', 'Upload with media.upload and use its path.', `${at}.image`);
  if ('canonical' in sent && seo.canonical && !/^(\/(?!\/)|https?:\/\/)/.test(seo.canonical)) fail('invalid_link', 'seo.canonical must be a path of the site or a web address.', 'Send a path like /services, or an address that starts with https://.', `${at}.canonical`);
  return seo;
}

const draftPath = (ctx: RunCtx, kind: 'page' | 'entry', id: string) => ctx.site.addresses().pathOf(kind, id);

/** Check HTML for a section and make sure its root carries data-kz-section="id" (added when missing). */
export function prepareSection(id: string, html: string): string {
  const problems = fragmentProblems(html);
  if (problems.length) fail('unsafe_html', `Section HTML is not allowed: ${problems[0]!.message}`, problems[0]!.fix, 'html', problems);
  let out = html;
  const frag = parse(html);
  const els = childEls(frag);
  if (els.length === 1 && els[0].tagName === 'section' && getAttr(els[0], 'data-kz-section') === undefined) {
    const at = els[0].sourceCodeLocation.startTag.startOffset + '<section'.length;
    out = html.slice(0, at) + ` data-kz-section="${id}"` + html.slice(at);
  }
  assertSectionRoot(out, id);
  return out;
}

function pageSummary(ctx: RunCtx, p: Page, path?: string) {
  return { id: p.id, locale: p.locale, slug: p.slug, title: p.title, status: p.status, path: path ?? null, group: p.group, sections: p.sections, ...(p.parent ? { parent: p.parent } : {}) };
}

// ---- pages ----
define({
  name: 'pages.list', title: 'List pages', scope: 'read',
  description: 'All pages with locale, path (draft view), status and section ids. search: true on those that show the results of a search (<kz-slot name="search">), notFound: true on the one that stands at wrong addresses (settings.notFoundPage): no link can lead there.',
  input: o({ locale: localeStr.optional() }),
  run(ctx, input) {
    const d = ctx.site.loadDraft({ brief: true }), table = ctx.site.addresses();
    return { pages: d.pages.filter((p) => !input.locale || p.locale === input.locale).map((p) => ({ ...pageSummary(ctx, p, table.pathOf('page', p.id)), ...(isNotFoundPage(d.settings, p) ? { notFound: true } : showsSearch(d, p) ? { search: true } : {}) })) };
  },
});

define({
  name: 'pages.get', title: 'Read a page', scope: 'read',
  input: o({ id: idStr }),
  run(ctx, input) {
    const p = mustPage(ctx, input.id);
    const table = ctx.site.addresses();
    const translations = ctx.site.pages().filter((x) => x.group === p.group).map((x) => ({ id: x.id, locale: x.locale, status: x.status, path: table.pathOf('page', x.id) ?? null }));
    return { ...p, path: table.pathOf('page', p.id) ?? null, translations, sectionOutlines: p.sections.map((sid) => ({ id: sid, exists: ctx.site.section(sid) !== undefined })) };
  },
});

define({
  name: 'pages.create', title: 'Create a page', scope: 'content', write: true, additive: true, atomic: true,
  description: 'A page is an ordered list of sections. slug "" = home page of its locale; without slug the address is made from the title, and a title without Latin letters (关于我们) gives "page-<number>", so send one that says it ("guan-yu"). Non-default locales get a URL prefix (/vi/...). Link a translation with translationOf (or use pages.translate). Refused when another page or an entry has the address (address_taken, slug_taken: the error names it), and for addresses of the server: /admin, /api, /healthz, /mcp (address_reserved). Sections can be listed now or added with sections.create {page}.',
  input: o({
    id: idStr.optional(), slug: slugStr.optional(), title: z.string().min(1).max(200), locale: localeStr.optional(), parent: idStr.optional(),
    status: statusEnum.default('published'), sections: z.array(idStr).default([]), seo: SeoSchema.default({}), navTitle: z.string().max(60).optional(),
    order: z.number().int().default(0), translationOf: idStr.optional(),
  }),
  example: { slug: 'services', title: 'Services', seo: { description: `Brakes, tires, oil changes and inspections at ${EXAMPLES.repair.name}.` } },
  run(ctx, input) {
    const L = siteLocale(ctx, input.locale);
    const def = ctx.site.settings().defaultLocale;
    if (input.id && ctx.site.page(input.id)) fail('page_exists', `Page "${input.id}" already exists.`, 'Use pages.update, or pass another id.', 'id');
    const slug = input.slug ?? addressFor(input.title, 'page', slugTaken(ctx, L, input.parent), ctx.site.pages().filter((p) => p.locale === L).length + 1);
    const id = input.id ?? freeId(ctx, slug || 'home', L === def ? '' : '-' + L.toLowerCase());
    if (input.parent) checkParent(ctx, id, input.parent);
    const group = input.translationOf ? mustPage(ctx, input.translationOf).group : id;
    for (const s of input.sections) if (ctx.site.section(s) === undefined) fail('section_not_found', `No section "${s}".`, 'Create sections first (sections.create) or leave sections empty.', 'sections');
    const page: Page = { id, locale: L, slug, title: input.title, ...(input.parent ? { parent: input.parent } : {}), group, status: input.status, sections: input.sections, seo: checkSeo(input.seo, input.seo, 'seo'), ...(input.navTitle ? { navTitle: input.navTitle } : {}), order: input.order, updatedAt: ctx.site.iso() };
    ctx.site.putPage(ctx.actor.name, page);
    const path = draftPath(ctx, 'page', id);
    if (path && !safePath(path)) fail('bad_path', `Path ${path} is not allowed.`, 'Use simple slugs.', 'slug');
    return pageSummary(ctx, page, path);
  },
});

define({
  name: 'pages.update', title: 'Update a page', scope: 'content', write: true, atomic: true,
  description: 'Change slug, title, status, parent, order or the ordered section list. seo merges (null deletes a key). Changing a slug of a published page adds a 301 automatically at publish. A move to an address that another page or an entry has, or the server (/admin, /api …), is refused, also when a subpage would get it. ifUpdatedAt: the updatedAt of the version you read (pages.get); refused (page_changed) when the page was saved again since.',
  input: o({
    id: idStr, slug: slugStr.optional(), title: z.string().min(1).max(200).optional(), parent: idStr.nullable().optional(), status: statusEnum.optional(),
    sections: z.array(idStr).optional(), seo: z.record(z.string(), z.unknown()).optional(), navTitle: z.string().max(60).nullable().optional(), order: z.number().int().optional(),
    ifUpdatedAt: z.string().max(40).optional(),
  }),
  example: { id: 'services', sections: ['services-hero', 'services-list', 'services-cta'] },
  run(ctx, input) {
    const p = mustPage(ctx, input.id);
    if (input.ifUpdatedAt !== undefined && input.ifUpdatedAt !== p.updatedAt) fail('page_changed', `Page "${p.id}" was saved again at ${p.updatedAt}. Nothing was changed.`, 'Read it with pages.get, check what is new, and send the updatedAt of that version.', 'ifUpdatedAt');
    if (input.sections) for (const s of input.sections) if (ctx.site.section(s) === undefined) fail('section_not_found', `No section "${s}".`, 'Create it with sections.create first.', 'sections');
    if (input.parent) checkParent(ctx, p.id, input.parent);
    const next: Page = {
      ...p,
      ...(input.slug !== undefined ? { slug: input.slug } : {}),
      ...(input.title !== undefined ? { title: input.title } : {}),
      ...(input.status !== undefined ? { status: input.status } : {}),
      ...(input.sections !== undefined ? { sections: input.sections } : {}),
      ...(input.order !== undefined ? { order: input.order } : {}),
      seo: input.seo ? checkSeo(SeoSchema.parse(mergePatch(p.seo, input.seo)), input.seo, 'seo') : p.seo,
      updatedAt: ctx.site.iso(),
    };
    if (input.parent === null) delete next.parent; else if (input.parent) next.parent = input.parent;
    if (input.navTitle === null) delete next.navTitle; else if (input.navTitle) next.navTitle = input.navTitle;
    ctx.site.putPage(ctx.actor.name, next);
    return pageSummary(ctx, next, draftPath(ctx, 'page', next.id));
  },
});

define({
  name: 'pages.delete', title: 'Delete a page', scope: 'content', write: true, atomic: true,
  description: 'Removes the page from the draft; sections used by no other page or entry are deleted too (keepSections:true keeps them). Its subpages move to the top level; refused when one would get an address in use there. uses, when there are any, names what still points to the page and is without it now: a menu, a link on another page, or a setting like legal.privacy, whose link buyers lose at the next publish. Tell the owner. To know before: goes in ifUnchanged of batch. Goes live at publish; undo can bring it back.',
  input: o({ id: idStr, keepSections: z.boolean().default(false) }),
  run(ctx, input) {
    const p = mustPage(ctx, input.id), uses = usesLost(ctx.site, ctx.actor, [], [], [`page:${p.id}`]);
    ctx.site.deletePage(ctx.actor.name, p.id);
    const removed: string[] = [];
    const usersOf = ctx.site.sectionUsers();
    if (!input.keepSections) for (const s of p.sections) if (!usersOf(s).length) { ctx.site.deleteSection(ctx.actor.name, s); removed.push(s); }
    return { deleted: p.id, sectionsDeleted: removed, ...(uses.length ? { uses } : {}) };
  },
});

define({
  name: 'pages.translate', title: 'Create a translation of a page', scope: 'content', write: true, additive: true, atomic: true,
  description: 'Copies the page and its sections into another locale (section ids get a "-<locale>" suffix) and links them as translations. Without slug it keeps the one of the page (with a number when that is taken). Then rewrite the texts with sections.patch.',
  input: o({ id: idStr, locale: localeStr, slug: slugStr.optional(), title: z.string().min(1).max(200).optional(), newId: idStr.optional() }),
  example: { id: 'services', locale: 'vi', slug: 'dich-vu', title: 'Dịch vụ' },
  run(ctx, input) {
    const src = mustPage(ctx, input.id);
    const L = siteLocale(ctx, input.locale);
    if (ctx.site.pages().some((x) => x.group === src.group && x.locale === L)) fail('translation_exists', `Page group "${src.group}" already has a "${L}" version.`, 'Update that page instead.', 'locale');
    const suffix = '-' + L.toLowerCase();
    if (input.newId && ctx.site.page(input.newId)) fail('page_exists', `Page "${input.newId}" already exists.`, 'Pass another newId, or none.', 'newId');
    const id = input.newId ?? freeId(ctx, src.id.replace(/-[a-z]{2,3}(-[a-z]{2})?$/, ''), suffix);
    const sections: string[] = [];
    for (const sid of src.sections) {
      const html = ctx.site.section(sid);
      if (html === undefined) continue;
      const nid = freeName(sid, (x) => ctx.site.section(x) !== undefined, { suffix });
      ctx.site.putSection(ctx.actor.name, nid, sectionCopy(html, nid));
      sections.push(nid);
    }
    let parent: string | undefined;
    if (src.parent) parent = ctx.site.pages().find((x) => x.group === ctx.site.page(src.parent!)?.group && x.locale === L)?.id;
    const slug = input.slug ?? (src.slug && freeName(src.slug, slugTaken(ctx, L, parent)));
    const page: Page = { ...src, id, locale: L, slug, title: input.title ?? src.title, sections, ...(parent ? { parent } : {}), updatedAt: ctx.site.iso() };
    if (parent) checkParent(ctx, id, parent); else delete page.parent;
    ctx.site.putPage(ctx.actor.name, page);
    return pageSummary(ctx, page, draftPath(ctx, 'page', id));
  },
});

// ---- sections ----
/** Stands for exactly this text of a section. */
const versionOf = (html: string) => sha256Hex(html).slice(0, 16);
const ifVersion = z.string().max(40).optional();

/** The section that is about to be changed; refused when it is not the version that the caller read. */
function sectionToChange(ctx: RunCtx, id: string, known: string | undefined): string {
  const html = ctx.site.section(id) ?? fail('section_not_found', `No section "${id}".`, 'List sections with sections.list, or create it with sections.create.', 'id');
  if (known !== undefined && known !== versionOf(html)) fail('section_changed', `Section "${id}" was saved again since you read it. Nothing was changed.`, 'Read it with sections.get, check what is new, and send the version of that answer.', 'ifVersion');
  return html;
}

define({
  name: 'sections.list', title: 'List sections', scope: 'read',
  description: 'Every section of the draft with what shows it (usedBy) and its title: its first heading, else its first words (left out when it has no text). With page only the ids of that page, in their order.',
  input: o({ page: idStr.optional() }),
  run(ctx, input) {
    if (input.page) return { sections: mustPage(ctx, input.page).sections };
    const usersOf = ctx.site.sectionUsers();
    return { sections: ctx.site.sectionIds().map((id) => ({ id, title: titleIn(ctx.site.section(id)!), usedBy: usersOf(id) })) };
  },
});

define({
  name: 'sections.get', title: 'Read a section', scope: 'read',
  description: 'HTML plus an outline: every element with its path ("0.2.1"), tag, class, short text — use paths in sections.patch. version stands for exactly this text: send it as ifVersion with your change.',
  input: o({ id: idStr }),
  run(ctx, input) {
    const html = ctx.site.section(input.id);
    if (html === undefined) fail('section_not_found', `No section "${input.id}".`, 'List sections with sections.list.', 'id');
    return { id: input.id, html, version: versionOf(html!), outline: outline(html!), usedBy: ctx.site.sectionUsers()(input.id) };
  },
});

define({
  name: 'sections.create', title: 'Create a section', scope: 'content', write: true, additive: true, atomic: true,
  description: 'Real HTML with one root <section data-kz-section="<id>" class="kz-section">. Use token classes and kz-* primitives; no scripts, no style=. With "page", the section is inserted into that page (at "position", default end).',
  input: o({ id: idStr.optional(), html: z.string().min(1).max(200_000), page: idStr.optional(), position: z.number().int().min(0).optional() }),
  example: { id: 'home-offer', page: 'home', position: 1, html: `<section data-kz-section="home-offer" class="kz-section alt"><div class="kz-container kz-stack"><span class="kz-eyebrow">${EXAMPLES.bakery.name}</span><h2>Bread baked this morning</h2><p>Sourdough, rye and rolls from our own oven.</p><div class="kz-cluster"><a class="kz-btn primary" href="/contact">Order for tomorrow</a></div></div></section>` },
  run(ctx, input) {
    const page = input.page ? mustPage(ctx, input.page) : undefined;
    const id = input.id ?? freeName(page?.id ?? 'section', (x) => ctx.site.section(x) !== undefined, { from: (page?.sections.length ?? 0) + 1 });
    if (ctx.site.section(id) !== undefined) fail('section_exists', `Section "${id}" already exists.`, 'Use sections.update or sections.patch, or pass another id.', 'id');
    const html = prepareSection(id, input.html);
    ctx.site.putSection(ctx.actor.name, id, html);
    if (page) {
      const list = [...page.sections];
      list.splice(input.position ?? list.length, 0, id);
      ctx.site.putPage(ctx.actor.name, { ...page, sections: list, updatedAt: ctx.site.iso() });
    }
    return { id, page: page?.id ?? null, outline: outline(html) };
  },
});

define({
  name: 'sections.update', title: 'Replace a section', scope: 'content', write: true, atomic: true,
  description: 'Replace the whole HTML (prefer sections.patch for small edits: it keeps untouched bytes). ifVersion: the version you read (sections.get); refused (section_changed) when the section was saved again since.',
  input: o({ id: idStr, html: z.string().min(1).max(200_000), ifVersion }),
  run(ctx, input) {
    sectionToChange(ctx, input.id, input.ifVersion);
    const html = prepareSection(input.id, input.html);
    ctx.site.putSection(ctx.actor.name, input.id, html);
    return { id: input.id, version: versionOf(html), outline: outline(html) };
  },
});

const pathSchema = z.union([z.string(), z.array(z.number().int().min(0))]);
const position = z.enum(['before', 'after', 'prepend', 'append']);
const opSchema = z.discriminatedUnion('op', [
  z.object({ op: z.literal('setText'), path: pathSchema, text: z.string(), node: z.number().int().min(0).optional().describe('Replace only this piece of the text directly inside the element (0 = the first) and keep the tags next to it, e.g. a <strong> or <br>. Without it, everything inside the element is replaced.') }),
  z.object({ op: z.literal('setAttr'), path: pathSchema, name: z.string(), value: z.string() }),
  z.object({ op: z.literal('removeAttr'), path: pathSchema, name: z.string() }),
  z.object({ op: z.literal('setClass'), path: pathSchema, class: z.string().optional(), add: z.array(z.string()).optional(), remove: z.array(z.string()).optional() }),
  z.object({ op: z.literal('insertHTML'), path: pathSchema, position, html: z.string() }),
  z.object({ op: z.literal('remove'), path: pathSchema }),
  z.object({ op: z.literal('move'), path: pathSchema, to: pathSchema, position }),
  z.object({ op: z.literal('duplicate'), path: pathSchema }),
  z.object({ op: z.literal('replaceHTML'), path: pathSchema, html: z.string() }),
]);

define({
  name: 'sections.patch', title: 'Edit a section by element path', scope: 'content', write: true, atomic: true,
  description: 'Operations on element paths from sections.get outline: setText, setAttr, removeAttr, setClass, insertHTML (before|after|prepend|append), remove, move, duplicate, replaceHTML. setText replaces everything inside the element; with node (0, 1…) only that piece of its text, so links and bold words next to it stay. Applied in order; paths shift after inserts/removes. One failure rejects all. Untouched markup keeps every byte. ifVersion as in sections.update: the paths then fit the version you read.',
  input: o({ id: idStr, ops: z.array(opSchema).min(1).max(200), ifVersion }),
  example: { id: 'home-hero', ops: [{ op: 'setText', path: '0.1', text: `Fresh bread from ${EXAMPLES.bakery.name}` }, { op: 'setAttr', path: '0.2.0', name: 'href', value: '/contact' }] },
  run(ctx, input) {
    const cur = sectionToChange(ctx, input.id, input.ifVersion);
    const html = applyOps(cur, input.ops as Op[], input.id);
    const problems = fragmentProblems(html);
    if (problems.length) fail('unsafe_html', `The result is not allowed: ${problems[0]!.message}`, problems[0]!.fix, 'ops', problems);
    ctx.site.putSection(ctx.actor.name, input.id, html);
    return { id: input.id, changed: html !== cur, version: versionOf(html), outline: outline(html) };
  },
});

define({
  name: 'sections.delete', title: 'Delete a section', scope: 'content', write: true, atomic: true,
  description: 'Deletes the section and removes it from every page and entry that lists it.',
  input: o({ id: idStr }),
  run(ctx, input) {
    for (const p of ctx.site.pages()) if (p.sections.includes(input.id)) ctx.site.putPage(ctx.actor.name, { ...p, sections: p.sections.filter((s) => s !== input.id), updatedAt: ctx.site.iso() });
    for (const e of ctx.site.entries()) if (e.sections.includes(input.id)) ctx.site.putEntry(ctx.actor.name, { ...e, sections: e.sections.filter((s) => s !== input.id), updatedAt: ctx.site.iso() });
    ctx.site.deleteSection(ctx.actor.name, input.id);
    return { deleted: input.id };
  },
});

// ---- menus ----
define({
  name: 'menus.list', title: 'List menus', scope: 'read',
  description: 'Menus per locale. The header uses settings.header.menu (default "main"), the footer settings.footer.menu (default "footer").',
  input: o({}),
  run: (ctx) => ({ menus: [...ctx.site.menus()].map(([key, items]) => ({ name: key.split(':')[0], locale: key.split(':')[1], items })) }),
});

define({
  name: 'menus.set', title: 'Replace a menu', scope: 'content', write: true,
  description: 'Items: {label, href, children?}. href: a site path, https URL, tel: or mailto:. children: sub-items of the same form. In the header they open as a submenu; in the footer an item with children is a column of links headed by its label, and items without children are listed with the contact details. An item with children may leave out href when it is only a heading. One menu per locale. A locale without one shows that of the main locale, whose links lead to the translations there; only links to one page in several languages stay, because visitors choose the language with them.',
  input: o({ name: idStr, locale: localeStr.optional(), items: z.array(MenuItemSchema).max(30) }),
  example: { name: 'main', items: [{ label: 'Services', href: '/services', children: [{ label: 'Brakes', href: '/services/brakes' }, { label: 'Tires', href: '/services/tires' }] }, { label: 'About', href: '/about' }, { label: 'Contact', href: '/contact' }] },
  run(ctx, input) {
    const L = siteLocale(ctx, input.locale);
    ctx.site.putMenu(ctx.actor.name, input.name, L, input.items);
    return { name: input.name, locale: L, items: input.items };
  },
});

define({
  name: 'menus.delete', title: 'Delete a menu', scope: 'content', write: true,
  input: o({ name: idStr, locale: localeStr.optional() }),
  run(ctx, input) {
    // One in a language that the site has no more can go too.
    const there = input.locale !== undefined && ctx.site.menus().has(`${input.name}:${input.locale}`), L = there ? input.locale! : siteLocale(ctx, input.locale);
    ctx.site.deleteMenu(ctx.actor.name, input.name, L);
    return { deleted: `${input.name}:${L}` };
  },
});

// ---- redirects ----
/** Under which the website stands: here, and as its copy at Cloudflare. */
export const siteDomains = ({ platform, site }: RunCtx): string[] => [...new Set([...mappedDomains(platform, site.slug), ...readCfConfig(site).domains])];
/** The names with which a link leads to the website itself (ownAddress): its domains and its main one. */
export const ownNames = (ctx: RunCtx): string[] => [...siteDomains(ctx), ...[withoutRemoved(ctx.platform, ctx.site.slug, ctx.site.settings()).primaryDomain ?? []].flat()];
/**
 * Those that it is going to have as well: while it has none but local ones, the names of the old websites that were imported, because their domain moves here. A website with a
 * name of its own can have taken over no more than the blog of a shop that stays where it is.
 */
export const comingNames = (ctx: RunCtx): string[] => { const own = ownNames(ctx); return own.every(localHost) ? [...own, ...importedFrom(ctx.site)] : own; };

/**
 * Checks and keeps a redirect of the draft, for redirects.set and for an import. Without `to` only with code 410, for what is gone for good. `auto`: from a former address of
 * an article to its present one, which an import knows; then its last part is a former name of the article (UrlTable.near).
 */
export function setRedirect(ctx: RunCtx, r: { from: string; to?: string; code?: number }, auto = false): { from: string; to: string; code: number } {
  const { code = 301 } = r, typed = r.from.trim(), from = redirectStart(typed), to = r.to?.startsWith('http') ? ownAddress(r.to, ownNames(ctx)) : r.to ?? '';
  if (!formerPath(typed)) fail('bad_path', `"${r.from}" is not a valid path.`, 'Use the path of the old address, like /old-page or /old price.html, or a whole folder, like /old/*.', 'from');
  if (typed.includes('?') && !from.includes('?')) fail('bad_path', `"${r.from}" cannot be redirected.`, `Of the addresses with a "?" only the short ones of WordPress can: "/?p=14907", "/?page_id=14907", "/?cat=14907" or "/?feed=rss2", also below a folder ("/blog/?p=14907"), with nothing else behind the "?".${from === '/' ? '' : ` Without that part, "${from}" is led on whatever stands behind it.`}`, 'from');
  if (serverAnswers(from)) fail('address_reserved', `A redirect cannot start at ${from}: ${serverAnswers(from)}.`, 'Leave this redirect out.', 'from');
  if (code === 410 && to) fail('invalid_input', 'An address that is gone for good (code 410) leads nowhere.', 'Leave out to, or leave out code to lead visitors there.', 'to');
  if (code !== 410 && !to) fail('invalid_input', 'A redirect needs an address that it leads to.', 'Send to, or "code":410 when the address is gone for good.', 'to');
  if (to.endsWith('/*') && !from.endsWith('/*')) fail('invalid_input', `${from} is one address, so there is nothing that "${to}" could carry over.`, from.includes('?') ? 'Send one address as to.' : `Send one address as to, or the whole folder as from: "${from}/*".`, 'to');
  if (to.startsWith('/') && redirectStart(to) === from) fail('redirect_loop', 'A redirect cannot point to itself.', to === r.to ? 'Pick another target.' : `${r.to} is ${to} on this website. Pick another target.`, 'to');
  ctx.site.putRedirect(ctx.actor.name, { from, to, code, auto });
  return { from, to, code };
}

define({
  name: 'redirects.list', title: 'List redirects', scope: 'read',
  description: 'Manual and automatic redirects (auto:true: added when a published path changes, and by an import from the former addresses of its articles). The last part of an address from which an automatic one leads to an article also finds that article below a date, in another folder or alone; one that you set counts for its own address. An import leads the short address of what stayed behind (/?p=12) to the address that this had, also where nothing stands (state "waiting"): both go wherever you lead that one. state "back": keep it, its page stands at from again, and browsers remember it. A from with "/*" at its end stands for a whole folder; code 410, with an empty to, for what is gone for good. Pages and files always win over redirects.',
  input: o({}),
  run(ctx) {
    const all = ctx.site.redirects().filter((r) => !isBack(r)), table = all.length ? buildUrlTable(ctx.site.loadDraft()) : undefined;
    return { redirects: all.map((r) => { const state = table!.keptFor(r); return { ...r, ...(state ? { state } : {}) }; }) };
  },
});

const oneRedirect = {
  from: z.string().startsWith('/').max(500), to: safeHref.or(z.literal('')).optional().describe('Left out only with code 410.'),
  code: z.union([z.literal(301), z.literal(302), z.literal(307), z.literal(308), z.literal(410)]).optional().describe('Default: 301'),
};
define({
  name: 'redirects.set', title: 'Add or change redirects', scope: 'content', write: true, atomic: true,
  description: 'For an address of a former website. from: a site path, typed or percent-encoded (a space is kept as %20), with a slash at its end or without, also that of an old file (/media/prices.pdf; read when no file is there); a whole folder, "/old/*"; or a short address of WordPress, "/?p=14907" (p, page_id or cat with a number, or "/?feed=rss2"; "/blog/?p=14907" of a blog in a folder), which also counts with other parameters beside it, and one with p for the same number with page_id. Nothing else behind a "?" can be kept, so it is refused. Not one at which the server answers (/admin, /mcp … : address_reserved). to: a site path or an https URL; one with a name of this website (its domains, primaryDomain) is kept as a path, and one with the name of the old website as you send it. For a folder, "/new/*" carries over what stands behind it ("/old/a/b" → "/new/a/b"), and any other address gets all of it. "code":410 without to: gone for good; visitors get the not-found page of the site, and search engines forget the address. The redirect of one address goes before that of a folder, the longest folder before the others, and pages and files before all; a page in the folder keeps /feed, /amp and what else WordPress adds behind it. When a target is redirected itself, visitors go straight to the end. From WordPress, "/wp-content/uploads/*" to "/media/*" also leads the smaller copies of a picture (photo-300x200.jpg) to the picture. No redirect is needed where the last part of the old address is the slug of just one page, article or product: /2018/09/first-steps finds /blog/first-steps by itself; nor for capital letters or what WordPress puts behind an address: /feed, /embed, /amp, /trackback, /comment-page-2, /page/9.',
  input: o({ ...oneRedirect, from: oneRedirect.from.optional(), redirects: z.array(o(oneRedirect)).min(1).max(1000).optional().describe('Many at once, each with from, to and code, in place of these three beside it. All of them are saved, or none') }),
  example: { from: '/old-prices', to: '/prices', code: 301 },
  run(ctx, { redirects, ...one }) {
    const { from } = one, [beside] = Object.keys(one);
    if (!redirects) return setRedirect(ctx, { ...one, from: from ?? fail('invalid_input', 'A redirect needs the address where it starts.', 'Send from, or many at once: {"redirects":[{"from":"/old-prices","to":"/prices"}]}.', 'from') });
    if (beside) fail('invalid_input', `"${beside}" stands beside the list, where it would count for none of them.`, 'Send from, to and code with each redirect of the list.', beside);
    return { redirects: redirects.map((r, i) => {
      try { return setRedirect(ctx, r); } catch (e) { throw e instanceof KzError ? new KzError(e.code, `${r.from}: ${e.message}`, e.fix, `redirects.${i}.${e.field ?? 'from'}`, e.data) : e; }
    }) };
  },
});

define({
  name: 'redirects.delete', title: 'Delete a redirect', scope: 'content', write: true,
  description: 'Leave one alone that starts where a page stands again. While it is there, the page opens at the address that it had in between too, for browsers that remember for good that the first one led there.',
  input: o({ from: z.string().startsWith('/') }),
  run(ctx, input) {
    const from = redirectStart(input.from.trim());
    ctx.site.deleteRedirect(ctx.actor.name, from);
    return { deleted: from };
  },
});

// ---- SEO ----
define({
  name: 'seo.set', title: 'Set SEO of a page or entry', scope: 'content', write: true, atomic: true,
  description: 'Merge patch on seo: title (exact <title>, skips the template), description, image (share picture, /media/… or https: PNG, JPEG, WebP or GIF, no SVG), noindex, canonical (a path or a web address; with another one than its own it is not in the sitemap), schema (array of extra schema.org JSON-LD objects with "@type"; LocalBusiness, WebSite, BreadcrumbList and FAQPage are automatic).',
  input: o({ page: idStr.optional(), entry: idStr.optional(), patch: z.record(z.string(), z.unknown()) }),
  example: { page: 'services', patch: { title: `Check-ups, fillings and crowns | ${EXAMPLES.dental.name}`, description: 'Dental care for adults and children: check-ups, cleanings, fillings and crowns.' } },
  run(ctx, input) {
    if (!!input.page === !!input.entry) fail('invalid_input', 'Send exactly one of page or entry.', 'Example: {"page":"home","patch":{"description":"…"}}.');
    const patched = (seo: Seo) => checkSeo(SeoSchema.parse(mergePatch(seo, input.patch)), input.patch, 'patch');
    if (input.page) {
      const p = mustPage(ctx, input.page);
      const seo = patched(p.seo);
      ctx.site.putPage(ctx.actor.name, { ...p, seo, updatedAt: ctx.site.iso() });
      return { page: p.id, seo };
    }
    const e = ctx.site.entry(input.entry!);
    if (!e) fail('entry_not_found', `No entry "${input.entry}".`, 'List entries with entries.list.', 'entry');
    const seo = patched(e!.seo);
    ctx.site.putEntry(ctx.actor.name, { ...e!, seo, updatedAt: ctx.site.iso() });
    return { entry: e!.id, seo };
  },
});
