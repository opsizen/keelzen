// Machine-readable files of a published view: sitemap.xml (with hreflang alternates), robots.txt, llms.txt.
import { escHtml } from '../core/util.js';
import { pick, t } from '../i18n/index.js';
import { weekHours } from '../core/hours.js';
import type { SiteData } from '../core/site.js';
import { urlTableOf } from './page.js';
import { emptyCategories, newestArticles, summaryOf } from './blog.js';

const xml = (s: string) => escHtml(s).replace(/"/g, '&quot;');

export function sitemapXml(d: SiteData, origin: string): string {
  const table = urlTableOf(d);
  const empty = new Set([...emptyCategories(d)].map((id) => 'entry:' + id));
  const noindex = new Set([
    ...empty,
    ...d.pages.filter((p) => p.seo.noindex).map((p) => 'page:' + p.id),
    ...d.entries.filter((e) => e.seo.noindex).map((e) => 'entry:' + e.id),
  ]);
  const lastmod = new Map<string, string>([...d.pages.map((p) => ['page:' + p.id, p.updatedAt] as const), ...d.entries.map((e) => ['entry:' + e.id, e.updatedAt] as const)]);
  const rows: string[] = [];
  const multi = d.settings.locales.length > 1;
  for (const r of table.routes()) {
    const key = `${r.kind}:${r.id}`;
    if (noindex.has(key) || d.settings.seo.noindex) continue;
    const alts = multi ? table.alternates(r).filter((a) => !empty.has(`${a.kind}:${a.id}`)) : [];
    const links = alts.length > 1 ? alts.map((a) => `<xhtml:link rel="alternate" hreflang="${xml(a.locale)}" href="${xml(origin + a.path)}"/>`).join('') : '';
    const lm = (lastmod.get(key) ?? d.at).slice(0, 10);
    rows.push(`<url><loc>${xml(origin + r.path)}</loc><lastmod>${lm}</lastmod>${links}</url>`);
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
  const desc = pick(s.description, L, L) || pick(s.tagline, L, L);
  if (desc) lines.push(`> ${desc.replace(/\n+/g, ' ')}`, '');
  const facts: string[] = [];
  if (b.phone) facts.push(`- Phone: ${b.phoneDisplay ?? b.phone}`);
  if (b.email) facts.push(`- Email: ${b.email}`);
  const a = b.address;
  if (a) facts.push(`- Address: ${[a.street, a.locality, [a.region, a.postalCode].filter(Boolean).join(' '), a.country].filter(Boolean).join(', ')}`);
  if ((b.hours ?? []).length) for (const d of weekHours(b)) if (d.state !== 'unknown') facts.push(`- ${t('en', 'days.' + d.day)}: ${d.state === 'open' ? d.ranges.map((r) => `${r.opens}–${r.closes}`).join(', ') : 'Closed'}`);
  if (facts.length) lines.push(...facts, '');
  const pages = table.routes().filter((r) => r.kind === 'page');
  const empty = emptyCategories(d);
  const articleTypes = [...d.types].filter(([, type]) => type.kind === 'article');
  const articles = articleTypes.flatMap(([id, type]) => [L, ...s.locales.filter((x) => x !== L)].flatMap((x) => newestArticles(d, table, id, x).map((e) => ({ e, type }))));
  const isArticle = new Set(articles.map(({ e }) => e.id));
  const entries = table.routes().filter((r) => r.kind === 'entry' && !isArticle.has(r.id) && !empty.has(r.id));
  if (pages.length) lines.push('## Pages', '', ...pages.map((r) => `- [${r.title}](${origin}${r.path})${r.locale !== L ? ` (${r.locale})` : ''}`), '');
  if (articles.length) lines.push('## Articles', '', ...articles.map(({ e, type }) => {
    const about = summaryOf(type, e)?.replace(/\s+/g, ' ');
    return `- [${e.title}](${origin}${table.pathOf('entry', e.id)})${e.locale !== L ? ` (${e.locale})` : ''}${about ? `: ${about}` : ''}`;
  }), '');
  if (entries.length) lines.push('## Items', '', ...entries.map((r) => `- [${r.title}](${origin}${r.path})${r.locale !== L ? ` (${r.locale})` : ''}`), '');
  return lines.join('\n');
}
