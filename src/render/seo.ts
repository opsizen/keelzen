// Machine-readable files of a published view: sitemap.xml (with hreflang alternates), robots.txt, llms.txt.
import { escHtml } from '../core/util.js';
import { ownAddress } from '../core/domain.js';
import type { Seo } from '../core/schema.js';
import { readablePath, type RouteKind } from '../core/urls.js';
import { pick, t } from '../i18n/index.js';
import { weekHours } from '../core/hours.js';
import { postalAddress } from '../core/address.js';
import { entryDay } from '../core/dates.js';
import type { Entry } from '../core/schema.js';
import type { SiteData } from '../core/site.js';
import { textMoment } from '../core/words.js';
import { urlTableOf } from './page.js';
import { emptyCategories, summaryOf } from './blog.js';
import { newestArticles } from './entries.js';

const xml = (s: string) => escHtml(s).replace(/"/g, '&quot;');

export function sitemapXml(d: SiteData, origin: string): string {
  const table = urlTableOf(d);
  const empty = new Set([...emptyCategories(d)].map((id) => 'entry:' + id)), names = [origin.replace(/^https?:\/\//, '')];
  /** Also what names another address as the right one: search engines keep that one. */
  const out = (kind: RouteKind) => ({ id, seo: { noindex, canonical } }: { id: string; seo: Seo }) => (noindex || (canonical && readablePath(ownAddress(canonical, names)) !== table.pathOf(kind, id)) ? [`${kind}:${id}`] : []);
  const hidden = new Set([...empty, ...d.pages.flatMap(out('page')), ...d.entries.flatMap(out('entry'))]);
  /** Of an article the day that its page names, in the time zone of the site. Of every other entry that of the last save, unless somebody has set one. */
  const lastOf = (e: Entry) => (d.types.get(e.type)?.kind === 'article' || e.changedAt ? entryDay(textMoment(e), d.settings.timezone) : e.updatedAt);
  const lastmod = new Map<string, string>([...d.pages.map((p) => ['page:' + p.id, p.updatedAt] as const), ...d.entries.map((e) => ['entry:' + e.id, lastOf(e)] as const)]);
  const rows: string[] = [];
  const multi = d.settings.locales.length > 1;
  for (const r of table.routes()) {
    const key = `${r.kind}:${r.id}`;
    if (hidden.has(key) || d.settings.seo.noindex) continue;
    const alts = multi ? table.alternates(r).filter((a) => !empty.has(`${a.kind}:${a.id}`)) : [];
    const links = alts.length > 1 ? alts.map((a) => `<xhtml:link rel="alternate" hreflang="${xml(a.locale)}" href="${xml(origin + table.href(a.path))}"/>`).join('') : '';
    const lm = (lastmod.get(key) ?? d.at).slice(0, 10);
    rows.push(`<url><loc>${xml(origin + table.href(r.path))}</loc><lastmod>${lm}</lastmod>${links}</url>`);
  }
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"${multi ? ' xmlns:xhtml="http://www.w3.org/1999/xhtml"' : ''}>\n${rows.join('\n')}\n</urlset>\n`;
}

/** A site that is hidden from search engines may be read all the same: only on its pages do they find the noindex. */
export function robotsTxt(d: SiteData, origin: string): string {
  return `User-agent: *\nAllow: /\nDisallow: /_kz/preview/\n${d.settings.seo.noindex ? '' : `\nSitemap: ${origin}/sitemap.xml\n`}`;
}

/** llms.txt (llmstxt.org): what the business is and where the important pages are, in Markdown. */
export function llmsTxt(d: SiteData, origin: string): string {
  const s = d.settings;
  const L = s.defaultLocale;
  const table = urlTableOf(d);
  const b = s.business;
  const lines: string[] = [`# ${s.name}`, ''];
  const desc = pick(s.description, L, s) || pick(s.tagline, L, s);
  if (desc) lines.push(`> ${desc.replace(/\n+/g, ' ')}`, '');
  const facts: string[] = [];
  if (b.phone) facts.push(`- Phone: ${b.phoneDisplay ?? b.phone}`);
  if (b.email) facts.push(`- Email: ${b.email}`);
  const a = b.address;
  if (a) facts.push(`- Address: ${[postalAddress(a, L), a.country].filter(Boolean).join(', ')}`);
  if ((b.hours ?? []).length) for (const d of weekHours(b)) if (d.state !== 'unknown') facts.push(`- ${t('en', 'days.' + d.day)}: ${d.state === 'open' ? d.ranges.map((r) => `${r.opens}–${r.closes}`).join(', ') : 'Closed'}`);
  if (facts.length) lines.push(...facts, '');
  const pages = table.routes().filter((r) => r.kind === 'page');
  const empty = emptyCategories(d);
  const articleTypes = [...d.types].filter(([, type]) => type.kind === 'article');
  const articles = articleTypes.flatMap(([id, type]) => [L, ...s.locales.filter((x) => x !== L)].flatMap((x) => newestArticles(d, table, id, x).map((e) => ({ e, type }))));
  const isArticle = new Set(articles.map(({ e }) => e.id));
  const entries = table.routes().filter((r) => r.kind === 'entry' && !isArticle.has(r.id) && !empty.has(r.id));
  if (pages.length) lines.push('## Pages', '', ...pages.map((r) => `- [${r.title}](${origin}${table.href(r.path)})${r.locale !== L ? ` (${r.locale})` : ''}`), '');
  if (articles.length) lines.push('## Articles', '', ...articles.map(({ e, type }) => {
    const about = summaryOf(type, e)?.replace(/\s+/g, ' ');
    return `- [${e.title}](${origin}${table.hrefOf('entry', e.id)})${e.locale !== L ? ` (${e.locale})` : ''}${about ? `: ${about}` : ''}`;
  }), '');
  if (entries.length) lines.push('## Items', '', ...entries.map((r) => `- [${r.title}](${origin}${table.href(r.path)})${r.locale !== L ? ` (${r.locale})` : ''}`), '');
  return lines.join('\n');
}
