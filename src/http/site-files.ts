// Scripts and fonts that belong to a site, at /_kz/site/<id>.<hash>.<js|woff2>, and how a preview reaches the files of a draft.
//
// A preview page has an origin of its own (the directive `sandbox` in PREVIEW_SANDBOX, without allow-same-origin): a script of the site runs
// in it, but it can read neither the admin's key in the storage of the browser nor the admin window around it, and no cookie goes with what
// it loads. So the addresses of draft files in a preview page carry a ticket (?ticket=) that opens these files and nothing else.
import type { Context, Hono, Next } from 'hono';
import { isMediaAddress } from '../core/media.js';
import type { Platform } from '../core/platform.js';
import { loadPublished } from '../core/publish.js';
import { SITE_FILES, scriptHash, siteFile } from '../core/scripts.js';
import type { SiteData } from '../core/site.js';
import { fontKey } from '../core/site-fonts.js';

/** For the content policy of previews. Popups stay in the sandbox too: a page of the site opened from here would run with its real origin. */
export const PREVIEW_SANDBOX = 'sandbox allow-scripts allow-forms allow-popups allow-modals';

const TYPES = { js: 'text/javascript; charset=utf-8', woff2: 'font/woff2' };

export interface SiteFilesOptions {
  /** Whose files are asked for (app.ts, mediaSite). */
  from: (c: Context) => { slug: string; guest: boolean } | undefined;
  /** Whether who asks may see the draft: token, preview cookie or ticket. */
  seesDraft: (c: Context, slug: string) => boolean;
  /** Headers of every answer. */
  headers: Record<string, string>;
  /** Cache-Control of a public file whose address changes with its content. */
  immutable: string;
}

export function mountSiteFiles(app: Hono, platform: Platform, { from, seesDraft, headers, immutable }: SiteFilesOptions): void {
  // What a ticket opens may be a draft: no cache keeps it. A preview page has another origin than the site, so its fonts and masks ask for CORS.
  const forPreview = async (c: Context, next: Next) => {
    await next();
    if (c.req.query('ticket') === undefined) return;
    c.header('cache-control', 'no-store');
    c.header('access-control-allow-origin', '*');
  };
  app.use('/media/*', (c, next) => (isMediaAddress(c.req.path) ? forPreview(c, next) : next()));
  app.use(`${SITE_FILES}*`, forPreview);

  app.get(`${SITE_FILES}:file`, async (c) => {
    const none = () => { c.header('cache-control', 'no-store'); return c.notFound(); };
    const file = siteFile(c.req.param('file'));
    // A script of the site is no service worker: that one would stand between visitors and later versions of the site.
    const site = file && c.req.header('service-worker') === undefined ? from(c) : undefined;
    if (!file || !site) return none();
    const find = (d: Pick<SiteData, 'scripts' | 'fonts'> | null): { code: string } | { sha: string } | undefined => {
      if (file.type === 'woff2') return d?.fonts.get(file.id)?.faces.find((f) => f.sha.startsWith(file.hash));
      const script = d?.scripts.get(file.id);
      return script && scriptHash(script) === file.hash ? script : undefined;
    };
    const db = platform.site(site.slug);
    const live = find(loadPublished(db));
    const found = live ?? (seesDraft(c, site.slug) ? find({ scripts: db.scripts(), fonts: db.fonts() }) : undefined);
    const body = found && ('code' in found ? found.code : (await platform.ports.blob.get(fontKey(site.slug, found.sha)))?.body);
    if (body === undefined) return none();
    return c.body(body as string | ArrayBuffer, 200, { ...headers, 'content-type': TYPES[file.type], 'cache-control': live && !site.guest ? immutable : 'no-store' });
  });
}
