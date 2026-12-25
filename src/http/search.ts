// What the search of a website needs from the server (render/search.ts): the index of a language at /_kz/search/<language>.<name>.json.
// The name changes with each publish, so everybody may keep the file; a page that is open since before it still asks for the old name, and gets what
// is there now. A preview page has a ticket in the address, because the texts of a draft are for nobody else; its origin is its own (site-files.ts).
// A website without a search has no index for anybody.
import type { Context, Hono } from 'hono';
import type { Platform } from '../core/platform.js';
import { loadPublished, previewData, type Preview } from '../core/publish.js';
import type { SiteData } from '../core/site.js';
import { hasSearch } from '../core/used-on.js';
import { searchIndex } from '../render/search-index.js';
import { searchPath } from '../render/search.js';

export interface SearchOptions {
  siteOf: (c: Context) => string | undefined;
  /** Which view of the site a preview shows. */
  previewAs: (c: Context) => Preview;
  /** Headers of every answer. */
  headers: Record<string, string>;
  /** Cache-Control of a file whose address changes with its content. */
  immutable: string;
}

const searched = new WeakMap<SiteData, boolean>();
/** Looked up once for each version of a website, because anybody can ask as often as they like. */
function isSearched(d: SiteData): boolean {
  let is = searched.get(d);
  if (is === undefined) searched.set(d, (is = hasSearch(d)));
  return is;
}

export function mountSearch(app: Hono, platform: Platform, { siteOf, previewAs, headers, immutable }: SearchOptions): void {
  app.get('/_kz/search/:file', async (c) => {
    const own = siteOf(c), ticket = c.req.query('ticket'), slug = ticket === undefined ? own : c.req.query('site') ?? own;
    if (ticket !== undefined) c.header('access-control-allow-origin', '*');
    c.header('cache-control', 'no-store');
    if (!slug || (ticket !== undefined && !(platform.instance.hasSite(slug) && platform.instance.verifyPreviewTicket(ticket, slug, 'search')))) return c.notFound();
    const site = platform.site(slug), d = ticket === undefined ? loadPublished(site) : previewData(site, previewAs(c));
    const locale = c.req.param('file').split('.')[0]!;
    const index = d && isSearched(d) ? await searchIndex(d, locale, ticket !== undefined) : undefined;
    if (!d || index === undefined) return c.notFound();
    return c.body(index, 200, { ...headers, 'content-type': 'application/json; charset=utf-8', 'cache-control': ticket === undefined && c.req.path === searchPath(d, locale) ? immutable : 'no-store' });
  });
}
