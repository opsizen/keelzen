// What the kind of an item type (article, category, author) adds to rendering: the parts of an article, its BlogPosting data
// and meta tags, the RSS feed, and which categories are empty. The fields stay normal fields: cover, summary and body are
// found by name (else the first image or rich text), categories and authors by the kind of the type a ref points to.
import { absUrl, escHtml, prune, tryDecode } from '../core/util.js';
import { dateValue, entryInstant, isoWithOffset } from '../core/dates.js';
import { mediaSrc } from '../core/media.js';
import { refGroups, refTargets } from '../core/refs.js';
import { pick, t } from '../i18n/index.js';
import type { Entry, ItemType, MediaItem } from '../core/schema.js';
import type { SiteData } from '../core/site.js';
import type { Feed, Route, UrlTable } from '../core/urls.js';
import { parse } from '../core/html/ops.js';
import { textOf } from './expand.js';

/** Articles in a feed: the newest ones. */
export const FEED_ITEMS = 20;
const EXCERPT = 200;

export interface Article {
  /** /media/… path of the cover. */
  cover?: string;
  media?: MediaItem;
  published?: Date;
  modified: Date;
  categories: Entry[];
  authors: Entry[];
}

/** Summary of an article, category or author: the field "summary", else the start of the rich text. */
export function summaryOf(type: ItemType, e: Entry): string | undefined {
  const own = e.fields.summary;
  if (typeof own === 'string' && own) return own;
  const rich = type.fields.find((f) => f.type === 'richtext' && f.name === 'body') ?? type.fields.find((f) => f.type === 'richtext');
  const text = rich ? textOf(parse(String(e.fields[rich.name] ?? ''))).replace(/\s+/g, ' ').trim() : '';
  if (text.length <= EXCERPT) return text || undefined;
  return text.slice(0, EXCERPT).replace(/\s+\S*$/, '') + '…';
}

export function articleOf(d: SiteData, e: Entry): Article {
  const type = d.types.get(e.type)!;
  const image = type.fields.find((f) => f.type === 'image' && f.name === 'cover') ?? type.fields.find((f) => f.type === 'image');
  const cover = image && typeof e.fields[image.name] === 'string' ? (e.fields[image.name] as string) : undefined;
  const targets = (kind: ItemType['kind']) => type.fields.filter((f) => f.type === 'ref' && d.types.get(f.to!)?.kind === kind)
    .flatMap((f) => refTargets(d.entries, f.to!, e.fields[f.name], e.locale));
  const published = entryInstant(e.date, d.settings.timezone);
  const saved = new Date(e.updatedAt);
  return {
    cover, media: cover ? d.media.get(tryDecode(cover.slice('/media/'.length)) ?? '') : undefined,
    published, modified: published && published > saved ? published : saved,
    categories: targets('category'), authors: targets('author'),
  };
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
    author: a.authors.length ? a.authors.map((x) => prune({ '@type': 'Person', name: x.title, url: absUrl(o.origin, table.pathOf('entry', x.id)) })) : [org],
    publisher: org,
    articleSection: a.categories.map((c) => c.title),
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
    ...a.authors.flatMap((x): [string, string][] => { const p = table.pathOf('entry', x.id); return p ? [['article:author', origin + p]] : []; }),
    ...a.categories.slice(0, 1).map((c): [string, string] => ['article:section', c.title]),
  ];
}

/** Entries of a type with a page in `locale`, newest first. */
export function newestArticles(d: SiteData, table: UrlTable, type: string, locale: string): Entry[] {
  const tz = d.settings.timezone;
  return d.entries.filter((e) => e.type === type && e.locale === locale && table.pathOf('entry', e.id))
    .sort((a, b) => dateValue(b.date, tz) - dateValue(a.date, tz) || a.title.localeCompare(b.title));
}

/** Ids of category entries that no article of the same locale is in. */
export function emptyCategories(d: SiteData): Set<string> {
  const used = new Set<string>();
  for (const e of d.entries) {
    const type = d.types.get(e.type);
    if (type?.kind !== 'article') continue;
    for (const f of type.fields) if (f.type === 'ref') for (const g of refGroups(e.fields[f.name])) used.add(`${f.to}|${e.locale}|${g}`);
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
  const about = page?.seo.description || pick(s.description, L, s.defaultLocale) || t(L, 'blog.description', { name: s.name });
  const items = newestArticles(d, table, feed.type, L).slice(0, FEED_ITEMS).map((e) => {
    const a = articleOf(d, e);
    const url = origin + table.pathOf('entry', e.id)!;
    const summary = summaryOf(type, e);
    return [
      '<item>',
      `<title>${xml(e.title)}</title>`,
      `<link>${xml(url)}</link>`,
      // Not the address: an article that gets a new slug must not come up as a new one in feed readers.
      `<guid isPermaLink="false">${xml(`${origin.replace(/^https?:\/\//, '')}:${e.id}`)}</guid>`,
      ...(summary ? [`<description>${xml(escHtml(summary))}</description>`] : []),
      ...(a.published ? [`<pubDate>${a.published.toUTCString()}</pubDate>`] : []),
      ...a.authors.map((x) => `<dc:creator>${xml(x.title)}</dc:creator>`),
      ...a.categories.map((c) => `<category>${xml(c.title)}</category>`),
      ...(a.cover && a.media ? [`<enclosure url="${xml(new URL(mediaSrc(d, a.cover), origin).href)}" length="${a.media.size}" type="${xml(a.media.mime)}"/>`] : []),
      '</item>',
    ].join('\n');
  });
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom" xmlns:dc="http://purl.org/dc/elements/1.1/">',
    '<channel>',
    `<title>${xml(feedTitle(d, feed))}</title>`,
    `<link>${xml(origin + (feed.page?.path ?? '/'))}</link>`,
    `<description>${xml(escHtml(about))}</description>`,
    `<language>${L}</language>`,
    `<lastBuildDate>${new Date(d.at).toUTCString()}</lastBuildDate>`,
    `<atom:link href="${xml(origin + feed.path)}" rel="self" type="application/rss+xml"/>`,
    ...items,
    '</channel>',
    '</rss>',
    '',
  ].join('\n');
}
