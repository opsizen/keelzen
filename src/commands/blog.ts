// blog.setup: item types, components and pages of a blog, made from the same parts an agent could make by hand.
import { z } from 'zod';
import { define, o, type RunCtx } from './registry.js';
import { createEntry } from './items.js';
import { ItemTypeSchema, localized, type Entry, type ItemType, type Page } from '../core/schema.js';
import { fail } from '../core/errors.js';
import { escHtml, slugify } from '../core/util.js';
import { getAttr, parse, walk } from '../core/html/ops.js';
import { blogRoute, buildUrlTable } from '../core/urls.js';
import { t } from '../i18n/index.js';
import { EXAMPLE_AUTHOR } from '../core/starter.js';

const PER_PAGE = 10;

const TYPES: Record<'category' | 'author' | 'article', ItemType> = {
  category: ItemTypeSchema.parse({
    name: 'Category', kind: 'category', url: '/blog/category/{slug}', template: 'blog-category', card: 'blog-category-card', sort: 'title',
    fields: [{ name: 'summary', label: 'Description', type: 'text' }],
  }),
  author: ItemTypeSchema.parse({
    name: 'Author', kind: 'author', url: '/blog/author/{slug}', template: 'blog-author', card: 'blog-author-card', sort: 'title',
    fields: [{ name: 'photo', label: 'Photo', type: 'image' }, { name: 'summary', label: 'Short bio', type: 'text' }],
  }),
  article: ItemTypeSchema.parse({
    name: 'Article', kind: 'article', url: '/blog/{slug}', template: 'blog-article', card: 'blog-article-card', sort: '-date',
    fields: [
      { name: 'summary', label: 'Summary', type: 'text' },
      { name: 'cover', label: 'Cover picture', type: 'image' },
      { name: 'body', label: 'Text', type: 'richtext', required: true },
      { name: 'categories', label: 'Categories', type: 'ref', to: 'category', many: true },
      { name: 'author', label: 'Author', type: 'ref', to: 'author' },
    ],
  }),
};

const list = (where: string) => `<kz-slot name="list" of="article"${where} per-page="${PER_PAGE}" cols="2"></kz-slot>`;

/** Components are shared by all languages, so they hold no words. */
const COMPONENTS: Record<string, { html: string; description: string }> = {
  'blog-article-card': {
    description: 'Card of an article in a list',
    html: `<article class="kz-card flush">
  <kz-link class="kz-media flat ratio-16x9 block"><kz-field name="cover"></kz-field></kz-link>
  <div class="kz-card-body">
    <p class="fs-s c-muted"><kz-field name="date"></kz-field></p>
    <h2 class="fs-xl"><kz-link class="no-underline"><kz-field name="title"></kz-field></kz-link></h2>
    <p><kz-field name="summary"></kz-field></p>
    <p class="fs-s"><kz-field name="categories"></kz-field></p>
  </div>
</article>
`,
  },
  'blog-article': {
    description: 'Page of an article',
    html: `<article class="kz-section tight">
  <div class="kz-container narrow kz-stack">
    <kz-slot name="breadcrumb"></kz-slot>
    <h1><kz-field name="title"></kz-field></h1>
    <p class="kz-lead"><kz-field name="summary"></kz-field></p>
    <div class="kz-cluster fs-s c-muted"><span><kz-field name="date"></kz-field></span><span><kz-field name="author"></kz-field></span><span><kz-field name="categories"></kz-field></span></div>
    <div class="kz-media"><kz-field name="cover" sizes="(max-width: 900px) 100vw, 832px"></kz-field></div>
    <div class="kz-prose"><kz-field name="body"></kz-field></div>
  </div>
</article>
`,
  },
  'blog-category-card': {
    description: 'Card of a category in a list',
    html: '<kz-link class="kz-card"><h2 class="fs-xl"><kz-field name="title"></kz-field></h2><p><kz-field name="summary"></kz-field></p></kz-link>\n',
  },
  'blog-category': {
    description: 'Page of a category with its articles',
    html: `<section class="kz-section tight">
  <div class="kz-container kz-stack">
    <kz-slot name="breadcrumb"></kz-slot>
    <h1><kz-field name="title"></kz-field></h1>
    <p class="kz-lead"><kz-field name="summary"></kz-field></p>
    ${list(' where="categories={id}"')}
  </div>
</section>
`,
  },
  'blog-author-card': {
    description: 'Card of an author in a list',
    html: '<kz-link class="kz-card"><div class="kz-avatar"><kz-field name="photo" sizes="96px"></kz-field></div><h2 class="fs-xl"><kz-field name="title"></kz-field></h2><p><kz-field name="summary"></kz-field></p></kz-link>\n',
  },
  'blog-author': {
    description: 'Page of an author with their articles',
    html: `<section class="kz-section tight">
  <div class="kz-container kz-stack">
    <kz-slot name="breadcrumb"></kz-slot>
    <div class="kz-avatar"><kz-field name="photo" sizes="96px"></kz-field></div>
    <h1><kz-field name="title"></kz-field></h1>
    <p class="kz-lead"><kz-field name="summary"></kz-field></p>
    ${list(' where="author={id}"')}
  </div>
</section>
`,
  },
};

/** What a page has: a list of articles, a main heading. Looks into its sections and the components in them. */
function contentOf(ctx: RunCtx, page: Page): { list: boolean; h1: boolean } {
  const components = ctx.site.components();
  const has = { list: false, h1: false };
  const look = (html: string, depth: number) => walk(parse(html), (el) => {
    if (el.tagName === 'h1') has.h1 = true;
    if (el.tagName === 'kz-slot' && getAttr(el, 'name') === 'list' && getAttr(el, 'of') === 'article') has.list = true;
    // As deep as a page renders them.
    if (el.tagName === 'kz-component' && depth < 4) look(components.get(getAttr(el, 'name') ?? '')?.html ?? '', depth + 1);
  });
  for (const id of page.sections) look(ctx.site.section(id) ?? '', 0);
  return has;
}

/** Why an existing type cannot serve the blog. Fields somebody added and another card or name are fine. */
function mismatch(have: ItemType, want: ItemType): string | undefined {
  if (have.kind !== want.kind) return `its kind is ${have.kind ?? 'not set'}, not ${want.kind}`;
  if (have.url !== want.url) return `its url is ${have.url ?? 'not set'}, not ${want.url}`;
  const f = want.fields.find((w) => !have.fields.some((h) => h.name === w.name && h.type === w.type && h.to === w.to && !!h.many === !!w.many));
  return f && `it has no field "${f.name}" of type ${f.type}${f.to ? ` to ${f.to}` : ''}${f.many ? ' (many)' : ''}`;
}

/** An entry per language of one localized name, linked as translations. */
function namedEntries(ctx: RunCtx, type: 'category' | 'author', name: z.infer<typeof localized>, note: (what: string, isNew: boolean) => void): void {
  const def = ctx.site.settings().defaultLocale;
  const names = Object.entries(typeof name === 'string' ? { [def]: name } : name).sort(([a], [b]) => Number(b === def) - Number(a === def));
  let first: Entry | undefined;
  for (const [locale, title] of names) {
    const old = ctx.site.entries(type).find((e) => e.locale === locale && (e.title === title || e.slug === slugify(title) || e.group === first?.group));
    const entry = old ?? createEntry(ctx, { type, title, locale, status: 'published', fields: {}, sections: [], seo: {}, order: 0, ...(first ? { translationOf: first.id } : {}) });
    first ??= entry;
    note(`entry ${entry.id}`, !old);
  }
}

define({
  name: 'blog.setup', title: 'Set up a blog', scope: 'design', write: true, additive: true,
  description: `Creates what a blog needs: item types article, category and author, their card and page components, and a page /blog in every site language with ${PER_PAGE} articles per page. Optional: categories and authors by name (a text for the default language, or {"en":"News","vi":"Tin tức"}). Run it again after adding a language: it adds only what is missing and never changes what is there. A blog page that is there without a list of articles keeps its content and gets the list at its end. Answers with the next steps. Draft until publish.`,
  input: o({ categories: z.array(localized).max(50).default([]), authors: z.array(localized).max(50).default([]) }),
  example: { categories: ['News', 'Guides'], authors: [EXAMPLE_AUTHOR] },
  run: (ctx, input) => ctx.site.db.transaction(() => {
    const created: string[] = [];
    const kept: string[] = [];
    const note = (what: string, isNew: boolean) => void (isNew ? created : kept).push(what);
    const by = ctx.actor.name;
    const types = ctx.site.types();
    for (const [id, want] of Object.entries(TYPES)) {
      const have = types.get(id);
      const why = have && mismatch(have, want);
      if (why) fail('type_exists', `The site has an item type "${id}" that is not the one of the blog: ${why}. Nothing was changed.`, `Give it this definition with types.set if its entries fit, or move its entries to a type with another id and delete it (types.delete); then run blog.setup again. Definition: ${JSON.stringify({ id, def: want })}`);
    }
    for (const [id, want] of Object.entries(TYPES)) {
      if (!types.has(id)) ctx.site.putType(by, id, want);
      note(`type ${id}`, !types.has(id));
    }
    const components = ctx.site.components();
    for (const [name, c] of Object.entries(COMPONENTS)) {
      if (!components.has(name)) ctx.site.putComponent(by, name, c);
      note(`component ${name}`, !components.has(name));
    }

    const s = ctx.site.settings();
    const blogIn = (locale: string) => blogRoute(buildUrlTable(ctx.site.loadDraft(), { drafts: true }), TYPES.article, locale);
    const free = (base: string, taken: (id: string) => boolean) => {
      let id = base;
      for (let i = 2; taken(id); i++) id = `${base}-${i}`;
      return id;
    };
    const pages: { locale: string; path: string }[] = [];
    const existing: string[] = [];
    for (const L of [s.defaultLocale, ...s.locales.filter((x) => x !== s.defaultLocale)]) {
      const old = blogIn(L);
      const suffix = L === s.defaultLocale ? '' : '-' + L.toLowerCase();
      const putList = (heading: string) => {
        const id = free(`blog-list${suffix}`, (x) => ctx.site.section(x) !== undefined);
        ctx.site.putSection(by, id, `<section data-kz-section="${id}" class="kz-section tight">\n  <div class="kz-container kz-stack">\n    ${heading && `<h1>${escHtml(heading)}</h1>\n    `}${list('')}\n  </div>\n</section>\n`);
        return id;
      };
      if (!old) {
        const id = free(`blog${suffix}`, (x) => !!ctx.site.page(x));
        const title = t(L, 'blog.title');
        const page: Page = { id, locale: L, slug: 'blog', title, group: blogIn(s.defaultLocale)?.group ?? id, status: 'published', sections: [putList(title)], seo: { description: t(L, 'blog.description', { name: s.name }) }, order: 0, updatedAt: ctx.site.iso() };
        ctx.site.putPage(by, page);
      }
      const route = blogIn(L)!;
      note(`page ${route.id}`, !old);
      pages.push({ locale: L, path: route.path });
      if (!old) continue;
      const page = ctx.site.page(old.id)!;
      const has = contentOf(ctx, page);
      if (!has.list) {
        const section = putList(has.h1 ? '' : page.title);
        const sections = [...page.sections, section];
        ctx.site.putPage(by, { ...page, sections, updatedAt: ctx.site.iso() });
        note(`section ${section}`, true);
        existing.push(`The page ${old.path} was there without a list of articles, so the section ${section} with the list was added at its end. To put it elsewhere, send the sections in your order: pages.update ${JSON.stringify({ id: page.id, sections })}.`);
      }
      if (page.status === 'draft') existing.push(`The page ${old.path} is a draft and stays off the live site until you set pages.update ${JSON.stringify({ id: page.id, status: 'published' })}.`);
    }
    for (const name of input.categories) namedEntries(ctx, 'category', name, note);
    for (const name of input.authors) namedEntries(ctx, 'author', name, note);

    return {
      created, kept, pages,
      next: [
        ...existing,
        'Categories and authors are entries: entries.create {"type":"category","title":"News"}, entries.create {"type":"author","title":"Robin Example","fields":{"summary":"Who writes here."}}.',
        'Upload pictures with media.upload; use the path as cover and in <img src="/media/…" alt="…"> inside the text.',
        'Write an article: entries.create {"type":"article","title":"…","fields":{"summary":"…","cover":"/media/blog/cover.jpg","body":"<p>…</p>","categories":["news"],"author":"robin-example"}}. Without date it gets today\'s date; another one goes next to title: "date":"YYYY-MM-DD".',
        ...(s.locales.length > 1 ? ['In another language: the same call with "locale" and "translationOf":"<id of the first version>". Categories and authors need a version in that language too.'] : []),
        `Link the blog in the menu: menus.set (send the whole menu with {"label":"${t(s.defaultLocale, 'blog.title')}","href":"${pages[0]!.path}"} added).`,
        'Run validate, look at it with preview.render {"path":"/blog"}, and publish when the site owner asks for it.',
      ],
    };
  }),
});
