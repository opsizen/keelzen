// blog.setup: item types, components and pages of a blog, made from the same parts an agent could make by hand.
import { z } from 'zod';
import { define, o, type RunCtx } from './registry.js';
import { createEntry } from './items.js';
import { sayCall } from '../core/calls.js';
import { ItemTypeSchema, localized, type Entry, type ItemType, type Page } from '../core/schema.js';
import { fail } from '../core/errors.js';
import { escHtml, freeName, slugify } from '../core/util.js';
import { getAttr, parse, walk } from '../core/html/ops.js';
import { blogRoute, localePrefix, normPath } from '../core/urls.js';
import { t } from '../i18n/index.js';
import { EXAMPLE_AUTHOR } from '../core/starter.js';

const PER_PAGE = 10;

type Kind = 'category' | 'tag' | 'author' | 'article';
const TYPES: Record<Kind, ItemType> = {
  category: ItemTypeSchema.parse({
    name: 'Category', kind: 'category', url: '/blog/category/{slug}', template: 'blog-category', card: 'blog-category-card', sort: 'title',
    fields: [{ name: 'summary', label: 'Description', type: 'text' }],
  }),
  tag: ItemTypeSchema.parse({
    name: 'Tag', kind: 'category', url: '/blog/tag/{slug}', template: 'blog-tag', card: 'blog-category-card', sort: 'title',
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

const pattern = z.string().max(200).regex(/^(?:\/[a-z0-9-]+)*\/\{slug\}$/, 'An address with {slug} at its end, like "/news/{slug}"').optional();
const setupInput = o({
  categories: z.array(localized).max(50).default([]), authors: z.array(localized).max(50).default([]), tags: z.array(localized).max(200).optional(),
  paths: o({ list: z.string().max(200).regex(/^\/(?:[a-z0-9][a-z0-9-]*(?:\/[a-z0-9][a-z0-9-]*){0,7})?$/, 'An address like "/news", one below a page that is there, like "/company/news", or "/" for the home page').optional(), article: pattern, category: pattern, tag: pattern, author: pattern }).optional()
    .describe('Other addresses than /blog and those below it, as a former website had them: {"list":"/news","article":"/{slug}","category":"/topic/{slug}"}. What is left out stands below list.'),
  perPage: z.number().int().min(1).max(100).optional().describe(`Articles on each page of a list, in what this call creates; ${PER_PAGE} without it.`),
});
type SetUp = z.infer<typeof setupInput>;
/** The item types with the addresses of this blog. */
function typesAt({ list = '/blog', ...urls }: NonNullable<SetUp['paths']> = {}): Record<Kind, ItemType> {
  const base = list === '/' ? '' : list, at = (kind: Kind): ItemType => ({ ...TYPES[kind], url: urls[kind] ?? TYPES[kind].url!.replace('/blog', base) });
  return { category: at('category'), tag: at('tag'), author: at('author'), article: at('article') };
}

type Field = ItemType['fields'][number];
/** Fields that a blog works without: a type of an older blog gets the one it lacks. Tags only for somebody who wants them. */
const PARENT: Field = { name: 'parent', label: 'Parent category', type: 'ref', required: false, to: 'category' };
const TAGS: Field = { name: 'tags', label: 'Tags', type: 'ref', required: false, to: 'tag', many: true };
const withField = (type: ItemType, f: Field): ItemType => ({ ...type, fields: type.fields.toSpliced(type.fields.findIndex((x) => x.name === 'categories') + 1 || type.fields.length, 0, f) });

const list = (where: string) => `<kz-slot name="list" of="article"${where} per-page="${PER_PAGE}" cols="2"></kz-slot>`;
const SHOW_TAGS = '<kz-field name="tags" as="chips"></kz-field>';
/** Page of a category or a tag; `below`: what stands between its description and its articles. */
const groupPage = (field: string, below = '') => `<section class="kz-section tight">
  <div class="kz-container kz-stack">
    <kz-slot name="breadcrumb"></kz-slot>
    <h1><kz-field name="title"></kz-field></h1>
    <p class="kz-lead"><kz-field name="summary"></kz-field></p>${below && `\n    ${below}`}
    ${list(` where="${field}={id}"`)}
  </div>
</section>
`;

/** Components are shared by all languages, so they hold no words. */
const COMPONENTS: Record<string, { html: string; description: string }> = {
  'blog-article-card': {
    description: 'Card of an article in a list',
    html: `<article class="kz-card flush">
  <kz-link class="kz-media flat ratio-16x9 block"><kz-field name="cover"></kz-field></kz-link>
  <div class="kz-card-body">
    <p class="fs-s c-muted"><kz-field name="date"></kz-field></p>
    <h2 class="fs-xl"><kz-link class="no-underline"><kz-field name="title"></kz-field></kz-link></h2>
    <p><kz-field name="summary" else="body"></kz-field></p>
    <p class="fs-s"><kz-field name="categories"></kz-field></p>
  </div>
</article>
`,
  },
  'blog-article': {
    description: 'Page of an article',
    html: `<article class="kz-section tight">
  <div class="kz-container">
    <div class="kz-read">
      <header class="kz-stack">
        <kz-slot name="breadcrumb"></kz-slot>
        <h1><kz-field name="title"></kz-field></h1>
        <p class="kz-lead"><kz-field name="summary"></kz-field></p>
        <div class="kz-meta"><span><kz-field name="author"></kz-field></span><span><kz-field name="date"></kz-field></span><span><kz-field name="updated"></kz-field></span><span><kz-field name="minutes"></kz-field></span></div>
      </header>
      <div class="kz-media"><kz-field name="cover" unless="body"></kz-field></div>
      <kz-slot name="toc" of="body" float></kz-slot>
      <div class="kz-prose"><kz-field name="body"></kz-field></div>
      <div class="kz-cluster gap-2xs kz-more"><kz-field name="categories" as="chips"></kz-field>${SHOW_TAGS}</div>
      <div class="kz-grid cols-2 kz-more"><kz-slot name="previous"></kz-slot><kz-slot name="next"></kz-slot></div>
    </div>
  </div>
</article>
<section class="kz-section tight alt kz-more">
  <div class="kz-container kz-stack">
    <kz-slot name="list" of="article" related limit="3" heading></kz-slot>
  </div>
</section>
`,
  },
  'blog-category-card': {
    description: 'Card of a category in a list',
    html: '<kz-link class="kz-card"><h2 class="fs-xl"><kz-field name="title"></kz-field></h2><p><kz-field name="summary"></kz-field></p></kz-link>\n',
  },
  'blog-category': {
    description: 'Page of a category with its articles',
    html: groupPage('categories', '<kz-slot name="list" of="category" where="parent={id}" as="chips"></kz-slot>'),
  },
  'blog-tag': {
    description: 'Page of a tag with its articles',
    html: groupPage('tags'),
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

/** Why an existing type cannot serve the blog. Fields somebody added, another card, name or address are fine. */
function mismatch(have: ItemType, want: ItemType): string | undefined {
  if (have.kind !== want.kind) return `its kind is ${have.kind ?? 'not set'}, not ${want.kind}`;
  if (!have.url) return `its url is not set, not ${want.url}`;
  const f = want.fields.find((w) => !have.fields.some((h) => h.name === w.name && h.type === w.type && h.to === w.to && !!h.many === !!w.many));
  return f && `it has no field "${f.name}" of type ${f.type}${f.to ? ` to ${f.to}` : ''}${f.many ? ' (many)' : ''}`;
}

/** An entry per language of one localized name, linked as translations. */
function namedEntries(ctx: RunCtx, type: 'category' | 'tag' | 'author', name: z.infer<typeof localized>, note: (what: string, isNew: boolean) => void): void {
  const def = ctx.site.settings().defaultLocale;
  const names = Object.entries(typeof name === 'string' ? { [def]: name } : name).sort(([a], [b]) => Number(b === def) - Number(a === def));
  let first: Pick<Entry, 'id' | 'group'> | undefined;
  for (const [locale, title] of names) {
    const slug = slugify(title);
    const old = ctx.site.entries(type).find((e) => e.locale === locale && (e.title === title || (slug && e.slug === slug) || e.group === first?.group));
    const entry = old ?? createEntry(ctx, { type, title, locale, status: 'published', fields: {}, sections: [], seo: {}, order: 0, ...(first ? { translationOf: first.id } : {}) });
    first ??= entry;
    note(`entry ${entry.id}`, !old);
  }
}

/** blog.setup, also for an import. `name`: the title of the page with the list, in the default language. */
export function setUpBlog(ctx: RunCtx, input: SetUp, name?: string) {
  return ctx.site.db.transaction(() => {
    const created: string[] = [];
    const kept: string[] = [];
    const note = (what: string, isNew: boolean) => void (isNew ? created : kept).push(what);
    const by = ctx.actor.name;
    const types = ctx.site.types();
    const extra: Record<string, Field> = { category: PARENT, ...(input.tags && { article: TAGS }) };
    const wanted = Object.entries(typesAt(input.paths)).filter(([id]) => id !== 'tag' || input.tags);
    for (const [id, plain] of wanted) {
      const have = types.get(id);
      // Somebody's own field `parent` is no reason to refuse a blog; a field `tags` that is something else is, for somebody who wants tags.
      const want = id === 'article' && input.tags && have?.fields.some((f) => f.name === 'tags') ? withField(plain, TAGS) : plain;
      const why = have && mismatch(have, want);
      if (why) fail('type_exists', `The site has an item type "${id}" that is not the one of the blog: ${why}. Nothing was changed.`, `Give it this definition with types.set if its entries fit, or move its entries to a type with another id and delete it (types.delete); then run blog.setup again. Definition: ${JSON.stringify({ id, def: want })}`, undefined, { name: have!.name });
    }
    for (const [id, want] of wanted) {
      const have = types.get(id), f = extra[id], lacks = f && !have?.fields.some((x) => x.name === f.name);
      // The addresses of entries that are there stay.
      const moves = have && input.paths && have.url !== want.url && !ctx.site.entries(id).length, type = moves ? { ...have, url: want.url } : have ?? want;
      if (!have || lacks || moves) ctx.site.putType(by, id, lacks ? withField(type, f) : type);
      note(`type ${id}`, !have);
      if (moves) note(`url ${want.url} of type ${id}`, true);
      if (have && lacks) note(`field ${id}.${f.name}`, true);
    }
    const components = ctx.site.components(), sized = (html: string) => html.replace(`per-page="${PER_PAGE}"`, `per-page="${input.perPage ?? PER_PAGE}"`);
    for (const [id, c] of Object.entries(COMPONENTS)) {
      if (id === 'blog-tag' && !input.tags) continue;
      if (!components.has(id)) ctx.site.putComponent(by, id, { ...c, html: sized(input.tags ? c.html : c.html.replace(SHOW_TAGS, '')) });
      note(`component ${id}`, !components.has(id));
    }
    /** The page of an article when it was there before; it stays as it is. */
    const article = components.get('blog-article')?.html;

    const s = ctx.site.settings(), url = ctx.site.types().get('article')!.url!, at = input.paths?.list;
    /** The page with the list of articles in a language: at the address that was asked for, else above the articles. */
    const blogIn = (locale: string) => {
      const table = ctx.site.addresses();
      if (at !== undefined) {
        const main = table.byPath.get(at), linked = main?.kind === 'page' && table.alternates(main).find((r) => r.locale === locale);
        // Else the page that has this address in that language, like the home page of a website that got another main language later.
        const there = linked || table.byPath.get(normPath(localePrefix(locale, s.defaultLocale) + at));
        return there?.kind === 'page' ? there : undefined;
      }
      const above = blogRoute(table, ctx.site.types().get('article')!, locale);
      if (above && !url.startsWith('/{')) return above;
      // Where no page stands above the articles, or the home page, their list may be on another one.
      const own = ctx.site.pages().find((p) => p.locale === locale && p.sections.some((x) => x.startsWith('blog-list')));
      return table.byPath.get((own && table.pathOf('page', own.id)) ?? '') ?? above;
    };
    /** Where a new page has this address: below the page above it. In another language than the main one it stands at the top until that page is there too. */
    const placeFor = (locale: string): Pick<Page, 'slug' | 'parent'> => {
      const parts = at?.slice(1).split('/') ?? [/^\/([a-z0-9][a-z0-9-]*)\/\{/.exec(url)?.[1] ?? 'blog'], slug = parts.pop()!, up = `/${parts.join('/')}`, table = ctx.site.addresses(), main = parts.length ? table.byPath.get(up) : undefined;
      if (parts.length && main?.kind !== 'page') fail('not_found', `There is no page at ${up}, so none can stand at ${at}.`, `Create it first: ${sayCall('pages.create', { slug: parts.at(-1), title: '…' })}${parts.length > 1 ? ' with the page above it as "parent"' : ''}. Or give the list an address like "/${slug}".`, 'paths.list');
      const parent = main && table.alternates(main).find((r) => r.locale === locale)?.id;
      return { slug, ...(parent ? { parent } : {}) };
    };
    const pages: { locale: string; path: string }[] = [];
    const existing: string[] = [];
    for (const L of [s.defaultLocale, ...s.locales.filter((x) => x !== s.defaultLocale)]) {
      const old = blogIn(L);
      const suffix = L === s.defaultLocale ? '' : '-' + L.toLowerCase();
      const putList = (heading: string, search = '') => {
        const id = freeName('blog-list', (x) => ctx.site.section(x) !== undefined, { suffix });
        ctx.site.putSection(by, id, `<section data-kz-section="${id}" class="kz-section tight">\n  <div class="kz-container kz-stack">\n    ${heading && `<h1>${escHtml(heading)}</h1>\n    `}${search}${sized(list(''))}\n  </div>\n</section>\n`);
        return id;
      };
      if (!old) {
        const id = freeName('blog', (x) => !!ctx.site.page(x), { suffix });
        const title = (L === s.defaultLocale && name) || t(L, 'blog.title');
        // The list in another language, when that one has no page in this language yet.
        const group = s.locales.map((x) => blogIn(x)?.group).find((g) => g && !ctx.site.pages().some((p) => p.group === g && p.locale === L));
        const page: Page = { id, locale: L, ...placeFor(L), title, group: group ?? id, status: 'published', sections: [putList(title, '<kz-slot name="search"></kz-slot>\n    ')], seo: { description: t(L, 'blog.description', { name: s.name }) }, order: 0, updatedAt: ctx.site.iso() };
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
        existing.push(`The page ${old.path} was there without a list of articles, so the section ${section} with the list was added at its end. To put it elsewhere, send the sections in your order: ${sayCall('pages.update', { id: page.id, sections })}.`);
      }
      if (page.status === 'draft') existing.push(`The page ${old.path} is a draft and stays off the live site until you set ${sayCall('pages.update', { id: page.id, status: 'published' })}.`);
    }
    for (const name of input.categories) namedEntries(ctx, 'category', name, note);
    for (const name of input.authors) namedEntries(ctx, 'author', name, note);
    for (const name of input.tags ?? []) namedEntries(ctx, 'tag', name, note);

    return {
      created, kept, pages,
      next: [
        ...existing,
        ...(input.tags && article && !article.includes('name="tags"') ? [`The component blog-article was there and stays as it is. To show the tags of an article, put ${SHOW_TAGS} into it (components.get, components.set).`] : []),
        ...(article && !/\bname="(?:toc|previous|next)"|\srelated\b/.test(article) ? ['The page of an article can also show its contents, the articles before and after it, related ones and the minutes it takes to read: site.guide {"topic":"blog"} says what to put into the component blog-article.'] : []),
        `Categories${input.tags ? ', tags' : ''} and authors are entries: entries.create {"type":"category","title":"News"}, below another one with "fields":{"parent":"news"}${input.tags ? '; entries.create {"type":"tag","title":"Tips"}' : ''}; entries.create {"type":"author","title":"Robin Example","fields":{"summary":"Who writes here."}}.`,
        'Upload pictures with media.upload; use the path as cover and in <img src="/media/…" alt="…"> inside the text.',
        `Write an article: entries.create {"type":"article","title":"…","fields":{"summary":"…","cover":"/media/blog/cover.jpg","body":"<p>…</p>","categories":["news"],${input.tags ? '"tags":["tips"],' : ''}"author":"robin-example"}}. Without date it gets today's date; another one goes next to title: "date":"YYYY-MM-DD".`,
        ...(s.locales.length > 1 ? ['In another language: the same call with "locale" and "translationOf":"<id of the first version>". Categories and authors need a version in that language too.'] : []),
        `Link the blog in the menu: menus.set (send the whole menu with {"label":"${name || t(s.defaultLocale, 'blog.title')}","href":"${pages[0]!.path}"} added).`,
        `Run validate, look at it with preview.render {"path":"${pages[0]!.path}"}, and publish when the site owner asks for it.`,
      ],
    };
  });
}

define({
  name: 'blog.setup', title: 'Set up a blog', scope: 'design', write: true, additive: true,
  description: `Creates what a blog needs: item types article, category and author, their card and page components, and a page /blog in every site language with a search field and ${PER_PAGE} articles per page. Optional: categories, authors and tags by name (a text for the default language, or {"en":"News","vi":"Tin tức"}). With tags, also [], the blog gets the item type tag and articles the field tags. A blog that had other addresses before keeps them with paths and perPage. Run it again after adding a language: it adds only what is missing and never changes what is there. A blog page that is there without a list of articles keeps its content and gets the list at its end. Answers with the next steps. Draft until publish.`,
  input: setupInput,
  example: { categories: ['News', 'Guides'], authors: [EXAMPLE_AUTHOR] },
  run: (ctx, input) => setUpBlog(ctx, input),
});
