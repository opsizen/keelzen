// What the kind of an item type (article, category, author) adds to rendering: the parts of an article, its BlogPosting data
// and meta tags, the RSS feed, and which categories are empty. The fields stay normal fields: cover, summary and body are
// found by name (else the first image or rich text), categories and authors by the kind of the type a ref points to. Tags are
// categories of a second type, in a field `tags` or of a type `tag`: search engines get them as keywords.
import { absUrl, escHtml, prune, tryDecode } from '../core/util.js';
import { entryInstant, isoWithOffset } from '../core/dates.js';
import { mediaSrc } from '../core/media.js';
import { countsFor, refTargets, withParents } from '../core/refs.js';
import { stepOf, textMoment, wordsOf } from '../core/words.js';
import { pick, t } from '../i18n/index.js';
import type { Entry, ItemType, MediaItem } from '../core/schema.js';
import type { SiteData } from '../core/site.js';
import { namesTags, type Feed, type Route, type UrlTable } from '../core/urls.js';
import { parse } from '../core/html/ops.js';
import { newestArticles } from './entries.js';
import type { Marked } from './reading.js';

type Node = any;

/** Articles in a feed: the newest ones. */
const FEED_ITEMS = 20;
const EXCERPT = 200;

export interface Article {
  /** /media/… path of the cover. */
  cover?: string;
  media?: MediaItem;
  published?: Date;
  modified: Date;
  categories: Entry[];
  tags: Entry[];
  authors: Entry[];
}

/** The start of a text without the piece of a word at its end. Japanese and Chinese have no spaces between words. */
const cutOff = (text: string): string => text.slice(0, EXCERPT).replace(/\s\S{0,30}$/, '') + '…';

/** Summary of an article, category or author: the field "summary", else the start of the rich text. `texts`: they are parsed already. */
export function summaryOf(type: ItemType, e: Entry, texts?: Map<string, Marked>): string | undefined {
  const own = e.fields.summary;
  if (typeof own === 'string' && own) return own;
  const rich = type.fields.find((f) => f.type === 'richtext' && f.name === 'body') ?? type.fields.find((f) => f.type === 'richtext');
  const text = rich ? wordsOf(texts?.get(rich.name)?.frag ?? parse(String(e.fields[rich.name] ?? ''))) : '';
  if (text.length <= EXCERPT) return text || undefined;
  return cutOff(text);
}

/** A part of a text that is no sentence, and what only stands beside the sentences. */
const PART = /^(?:h[1-6]|[uod]l|table|pre|details)$/, BESIDE = /^(?:figure|picture|video|audio|iframe|svg|style|script|kz-.*)$/;
/** A text without what a step is called, like "Step 1:". Where it goes on without a sign, like "Step 1 is the hardest", the words belong to the sentence. */
function withoutStep(text: string): string {
  const label = stepOf(text)?.label ?? '';
  return label === text || /(?:[:.)–—-]\s+|：\s*)$/.test(label) ? text.slice(label.length) : text;
}
const starts = new WeakMap<Entry, Map<string, string>>();
/** The first sentence or two of a rich text for a card, of the paragraphs that it begins with. Kept, because a list shows many. */
export function startOf(e: Entry, field: string): string {
  let kept = starts.get(e);
  if (!kept) starts.set(e, (kept = new Map()));
  let start = kept.get(field);
  if (start === undefined) kept.set(field, (start = firstSentences(String(e.fields[field] ?? ''), e.locale)));
  return start;
}
function firstSentences(html: string, locale: string): string {
  let said: string[] = [];
  // Below a heading or behind a list something else begins. What stands before the first words is passed over.
  const read = (n: Node): boolean => (n.childNodes ?? []).every((x: Node) => {
    if (PART.test(x.nodeName)) return !said.length;
    if (x.nodeName !== 'p' && x.nodeName !== '#text') return BESIDE.test(x.nodeName) || read(x);
    const rest = withoutStep(wordsOf(x));
    if (rest) said.push(rest);
    return said.join(' ').length < 2 * EXCERPT;
  });
  // The first lines are read much sooner than a long article, and more of it only where they are not enough.
  for (let most = 2_000; read(parse(html.slice(0, most))) && html.length > most; most *= 4) said = [];
  const all = said.join(' ');
  let whole = '', n = 0;
  for (const { index, segment } of new Intl.Segmenter(locale, { granularity: 'sentence' }).segment(all)) {
    const next = all.slice(0, index + segment.length).trim();
    // More than two only where they say as little as a greeting.
    if (next.length > EXCERPT || (n++ > 1 && whole.length >= 40)) break;
    whole = next;
  }
  // A colon announces a list that is not here.
  return (whole.length >= 40 || whole === all ? whole : cutOff(all)).replace(/\s?[:：]$/, '…');
}

/** The entries that an article names as its categories, its tags or its authors. */
const named = (d: SiteData, e: Entry, what: 'category' | 'tag' | 'author'): Entry[] => d.types.get(e.type)!.fields.filter((f) => {
  const kind = f.type === 'ref' ? d.types.get(f.to!)?.kind : undefined;
  return what === 'author' ? kind === what : kind === 'category' && (what === 'tag') === namesTags(f);
}).flatMap((f) => refTargets(d.entries, f.to!, e.fields[f.name], e.locale));

export function articleOf(d: SiteData, e: Entry): Article {
  const type = d.types.get(e.type)!;
  const image = type.fields.find((f) => f.type === 'image' && f.name === 'cover') ?? type.fields.find((f) => f.type === 'image');
  const cover = image && typeof e.fields[image.name] === 'string' ? (e.fields[image.name] as string) : undefined;
  const published = entryInstant(e.date, d.settings.timezone);
  const written = entryInstant(textMoment(e), d.settings.timezone) ?? new Date(e.updatedAt);
  return {
    cover, media: cover ? d.media.get(tryDecode(cover.slice('/media/'.length)) ?? '') : undefined,
    published, modified: published && published > written ? published : written,
    categories: named(d, e, 'category'), tags: named(d, e, 'tag'), authors: named(d, e, 'author'),
  };
}

/** What stands between the blog and an entry on the way to it: the first category of an article that has a page, below those above it; for a category those alone. */
export function categoriesAbove(d: SiteData, table: UrlTable, e: Entry): Entry[] {
  const kind = d.types.get(e.type)?.kind, hasPage = (x: Entry) => !!table.pathOf('entry', x.id);
  const first = kind === 'article' ? named(d, e, 'category').find(hasPage) : undefined;
  return (first ? withParents(d, first) : kind === 'category' ? withParents(d, e).slice(1) : []).filter(hasPage).reverse();
}

/** The feed of the blog that a page belongs to: the blog page itself, or a page of an article, category or author. */
export function feedOf(d: SiteData, table: UrlTable, route: Route): Feed | undefined {
  const feeds = [...table.feeds.values()].filter((f) => f.locale === route.locale);
  if (route.kind === 'page') return feeds.find((f) => f.page?.id === route.id);
  const type = d.entries.find((e) => e.id === route.id)!.type;
  const kind = d.types.get(type)?.kind;
  if (!kind) return undefined;
  if (kind === 'article') return feeds.find((f) => f.type === type);
  return feeds.find((f) => d.types.get(f.type)!.fields.some((x) => x.type === 'ref' && x.to === type)) ?? feeds[0];
}

export function blogPostingLd(d: SiteData, table: UrlTable, e: Entry, a: Article, o: { origin: string; url: string; image?: string; description?: string }): unknown {
  const s = d.settings;
  const org = prune({ '@type': 'Organization', '@id': o.origin + '/#business', name: s.name, url: o.origin + '/', logo: absUrl(o.origin, mediaSrc(d, s.logo.src ?? '')) });
  return prune({
    '@context': 'https://schema.org',
    '@type': 'BlogPosting',
    headline: e.title,
    description: o.description,
    image: o.image ? [o.image] : undefined,
    datePublished: a.published && isoWithOffset(a.published, s.timezone),
    dateModified: isoWithOffset(a.modified, s.timezone),
    author: a.authors.length ? a.authors.map((x) => prune({ '@type': 'Person', name: x.title, url: absUrl(o.origin, table.hrefOf('entry', x.id)) })) : [org],
    publisher: org,
    articleSection: a.categories.map((c) => c.title),
    keywords: a.tags.map((x) => x.title),
    inLanguage: e.locale,
    mainEntityOfPage: o.url,
  });
}

/** Open Graph article tags as [property, content]. */
export function articleMeta(d: SiteData, table: UrlTable, a: Article, origin: string): [string, string][] {
  const tz = d.settings.timezone;
  return [
    ...(a.published ? [['article:published_time', isoWithOffset(a.published, tz)] as [string, string]] : []),
    ['article:modified_time', isoWithOffset(a.modified, tz)],
    ...a.authors.flatMap((x): [string, string][] => { const p = table.hrefOf('entry', x.id); return p ? [['article:author', origin + p]] : []; }),
    ...a.categories.slice(0, 1).map((c): [string, string] => ['article:section', c.title]),
    ...a.tags.map((x): [string, string] => ['article:tag', x.title]),
  ];
}

/** Ids of category entries that no article of the same locale is in, nor in one below them. */
export function emptyCategories(d: SiteData): Set<string> {
  const used = new Set<string>();
  for (const e of d.entries) {
    const type = d.types.get(e.type);
    if (type?.kind !== 'article') continue;
    for (const f of type.fields) if (f.type === 'ref') for (const g of countsFor(d, e, f)) used.add(`${f.to}|${e.locale}|${g}`);
  }
  return new Set(d.entries.filter((e) => d.types.get(e.type)?.kind === 'category' && !used.has(`${e.type}|${e.locale}|${e.group}`)).map((e) => e.id));
}

export const feedTitle = (d: SiteData, feed: Feed): string => `${feed.page?.title ?? t(feed.locale, 'blog.title')} | ${d.settings.name}`;

/** Plain text in XML. The RSS profile asks for these references, because readers differ in how they undo &amp; and &lt;. */
const xml = (s: string) => s.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, '').replace(/&/g, '&#x26;').replace(/</g, '&#x3C;').replace(/>/g, '&#x3E;').replace(/"/g, '&#x22;');

/** RSS 2.0 (https://www.rssboard.org/rss-specification) of the newest articles in one language. */
export function feedXml(d: SiteData, table: UrlTable, feed: Feed, origin: string): string {
  const s = d.settings;
  const L = feed.locale;
  const type = d.types.get(feed.type)!;
  const page = feed.page && d.pages.find((p) => p.id === feed.page!.id);
  const about = page?.seo.description || pick(s.description, L, s) || t(L, 'blog.description', { name: s.name });
  // The articles that stood in the feed of a former website have their mark of there (Entry.guid). Older ones than these had left that feed: to its readers they would be new.
  const newest = newestArticles(d, table, feed.type, L).slice(0, FEED_ITEMS), end = newest.map((e) => !!e.guid).lastIndexOf(true) + 1;
  const items = newest.slice(0, end || FEED_ITEMS).map((e) => {
    const a = articleOf(d, e);
    const url = origin + table.hrefOf('entry', e.id)!;
    const summary = summaryOf(type, e);
    return [
      '<item>',
      `<title>${xml(e.title)}</title>`,
      `<link>${xml(url)}</link>`,
      // Not the address: an article that gets a new slug must not come up as a new one in feed readers. Nor one that has moved here with its feed.
      `<guid isPermaLink="false">${xml(e.guid ?? `${origin.replace(/^https?:\/\//, '')}:${e.id}`)}</guid>`,
      ...(summary ? [`<description>${xml(escHtml(summary))}</description>`] : []),
      ...(a.published ? [`<pubDate>${a.published.toUTCString()}</pubDate>`] : []),
      ...a.authors.map((x) => `<dc:creator>${xml(x.title)}</dc:creator>`),
      ...[...a.categories, ...a.tags].map((c) => `<category>${xml(c.title)}</category>`),
      ...(a.cover && a.media ? [`<enclosure url="${xml(new URL(mediaSrc(d, a.cover), origin).href)}" length="${a.media.size}" type="${xml(a.media.mime)}"/>`] : []),
      '</item>',
    ].join('\n');
  });
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom" xmlns:dc="http://purl.org/dc/elements/1.1/">',
    '<channel>',
    `<title>${xml(feedTitle(d, feed))}</title>`,
    `<link>${xml(origin + table.href(feed.page?.path ?? '/'))}</link>`,
    `<description>${xml(escHtml(about))}</description>`,
    `<language>${L}</language>`,
    `<lastBuildDate>${new Date(d.at).toUTCString()}</lastBuildDate>`,
    `<atom:link href="${xml(origin + table.href(feed.path))}" rel="self" type="application/rss+xml"/>`,
    ...items,
    '</channel>',
    '</rss>',
    '',
  ].join('\n');
}
