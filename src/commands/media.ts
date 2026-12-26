// Media: upload from a public URL (SSRF-safe fetch) or base64, list, alt text, delete. The smaller sizes of a picture are made when a page or an entry
// shows it, or when somebody asks for them (core/variants.ts, render/ahead.ts).
import { z } from 'zod';
import { define, o } from './registry.js';
import { fail } from '../core/errors.js';
import { base64Decode, fileNameFor, randomHex, tryDecode } from '../core/util.js';
import { sha256HexNative } from '../core/sha256.js';
import { MAX_MEDIA_BYTES, MAX_PART_BYTES, MIME, extOf, isRaster, mediaKey, probeHeader, sniff, uploadLimits, validMediaPath } from '../core/media.js';
import { isFilm } from '../core/video.js';
import { vectorsInDocument } from '../core/html/safe.js';
import { localeStr, type MediaItem, type Settings } from '../core/schema.js';
import type { Platform } from '../core/platform.js';
import { dropUnneededOriginals, keepReplaced } from '../core/originals.js';
import type { Site } from '../core/site.js';

export const EXT_FOR: Record<string, string> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp', 'image/avif': 'avif', 'image/svg+xml': 'svg', 'application/pdf': 'pdf', 'image/x-icon': 'ico', 'video/mp4': 'mp4', 'video/webm': 'webm' };
/** How a film from a phone or a camera becomes one that every browser plays. */
const MAKE_MP4 = 'ffmpeg -i in.mov -an -vf scale=1280:-2 -c:v libx264 -crf 26 -pix_fmt yuv420p -movflags +faststart out.mp4';

/** Alt text input: one string (for `locale`, default the site default locale) or {locale: text}. "" removes a locale's text. */
const altInput = z.union([z.string().max(300), z.record(localeStr, z.string().max(300))]);
type AltInput = z.infer<typeof altInput>;

/**
 * Apply alt text to a media item. The default locale's text lives in `alt` (the fallback for every locale), other
 * locales in `alts`. Locales the site does not have are refused.
 */
export function withAlt(item: MediaItem, alt: AltInput, s: Settings, locale?: string): MediaItem {
  const set = typeof alt === 'string' ? { [locale ?? s.defaultLocale]: alt } : alt;
  const next: MediaItem = { ...item, alts: { ...(item.alts ?? {}) } };
  for (const [l, text] of Object.entries(set)) {
    if (!s.locales.includes(l)) fail('unknown_locale', `The site has no locale "${l}".`, `Use one of: ${s.locales.join(', ')}.`, 'alt');
    const v = text.trim();
    if (l !== s.defaultLocale && v) next.alts![l] = v; else delete next.alts![l];
    if (l === s.defaultLocale) { if (v) next.alt = v; else delete next.alt; }
  }
  if (!Object.keys(next.alts!).length) delete next.alts;
  return next;
}

/** Store bytes as a media item after type sniffing, SVG safety check and dimension probing. A file they replace is kept by its hash. */
export async function storeMedia(platform: Platform, site: Site, body: Uint8Array, o2: { path: string; overwrite?: boolean; existing?: MediaItem; createdAt: string }): Promise<MediaItem> {
  if (body.length === 0) fail('empty_file', 'The file is empty.', 'Send a non-empty file.', 'data');
  if (body.length > MAX_MEDIA_BYTES) fail('too_large', `The file is ${body.length} bytes; the limit is ${MAX_MEDIA_BYTES} bytes (15 MB).`, sniff(body)?.startsWith('video/') ? `Make it shorter or smaller: ${MAKE_MP4}` : 'Resize or compress it first.', 'data', { max: MAX_MEDIA_BYTES });
  const mime = sniff(body);
  if (!mime) fail('unsupported_type', 'Only PNG, JPEG, GIF, WebP, AVIF, SVG, ICO, PDF, MP4 and WebM files are accepted.', `Convert the file to one of those types. A film (.mov, .mkv, .avi): ${MAKE_MP4} (leave out -an to keep the sound).`, 'data', { film: isFilm(body) });
  if (MIME[extOf(o2.path)] !== mime && !(mime === 'image/jpeg' && /^jpe?g$/.test(extOf(o2.path)))) fail('extension_mismatch', `The file is ${mime} but the path ends in .${extOf(o2.path)}.`, `Use the .${EXT_FOR[mime!]} extension.`, 'path', { is: EXT_FOR[mime!], ends: extOf(o2.path) });
  if (mime === 'image/svg+xml') {
    const v = vectorsInDocument(new TextDecoder().decode(body));
    if (v.length) fail('unsafe_svg', `The SVG contains active content (${v[0]!.code}).`, 'Export the SVG without scripts, event handlers or external links.', 'data');
  }
  if (o2.existing && !o2.overwrite) fail('media_exists', `Media "${o2.path}" already exists.`, 'Send overwrite:true (needs publish scope) or another path.', 'path');
  const info = (isRaster(mime!) ? await platform.ports.images.probe(body).catch(() => null) : null) ?? probeHeader(body);
  const sha = await sha256HexNative(body);
  const other = await keepReplaced(platform, site, o2.path, sha);
  await platform.ports.blob.put(mediaKey(site.slug, o2.path), body, { contentType: mime });
  const replaced = other || (o2.existing && (o2.existing.replaced || o2.existing.sha !== sha));
  return { path: o2.path, mime: mime!, size: body.length, ...(info ? { width: info.width, height: info.height } : {}), sha, ...(replaced ? { replaced } : {}), createdAt: o2.createdAt };
}

define({
  name: 'media.upload', title: 'Upload a media file', scope: 'content', write: true, openWorld: true,
  description: (platform) => {
    const { bodyMB, fileMB } = uploadLimits(platform.maxApiBody);
    return `From a public https URL (internal addresses are blocked) or base64 data (one request carries up to ${bodyMB} MB of JSON, so base64 works for files up to ${fileMB} MB). Files from your own machine that are bigger, or when your client limits request size: media.uploadChunk. Then use <img src="/media/<path>" alt="…">: the platform adds width/height and AVIF/WebP srcset. A video: <kz-video webm mp4 poster> (site.guide). Visitors get the file after the next publish; until then its address answers 404 except in the draft preview or with your Authorization header. Max 15 MB per file (PNG, JPEG, GIF, WebP, AVIF, SVG, ICO, PDF, MP4, WebM). overwrite:true replaces a file (needs publish scope); the live site keeps the old picture until publish, and undo or rollback bring it back.`;
  },
  input: o({ url: z.string().url().optional(), data: z.string().optional(), path: z.string().max(300).optional(), alt: altInput.optional().describe('Alt text: a string (default locale) or {"en":"…","vi":"…"}.'), overwrite: z.boolean().default(false) }),
  example: { url: 'https://images.example.com/counter.jpg', path: 'shop/counter.jpg', alt: 'Counter with fresh bread' },
  async run(ctx, input) {
    if (!!input.url === !!input.data) fail('invalid_input', 'Send exactly one of url or data.', 'Example: {"url":"https://…/photo.jpg","alt":"…"}.');
    if (input.overwrite && !ctx.actor.scopes.some((s) => s === 'publish' || s === 'admin')) fail('forbidden', 'Overwriting media needs scope "publish".', 'Upload under a new path instead.', 'overwrite');
    let body: Uint8Array;
    if (input.url) {
      const r = await ctx.platform.ports.fetcher.safeFetch(input.url, { maxBytes: MAX_MEDIA_BYTES, field: 'url', timeoutMs: 30_000 });
      if (!r.ok) fail('fetch_failed', `The URL answered HTTP ${r.status}.`, 'Check the URL opens in a browser.', 'url');
      body = r.body;
    } else {
      try { body = base64Decode(input.data!); } catch { fail('invalid_base64', 'data is not valid base64.', 'Send the file bytes as base64 (a data: URL prefix is fine).', 'data'); }
    }
    const mime = sniff(body!);
    const last = input.url ? new URL(input.url).pathname.split('/').pop()! : '';
    const path = input.path ?? fileNameFor(tryDecode(last) ?? last, (x) => !!ctx.site.media(x), { ext: EXT_FOR[mime ?? ''] ?? 'bin', from: ctx.site.mediaList().length + 1 });
    if (!validMediaPath(path)) fail('bad_path', `Media path "${path}" is not valid.`, 'Use letters, digits, . _ - and up to 4 folders, e.g. "gallery/shop-01.jpg".', 'path');
    const stored = await storeMedia(ctx.platform, ctx.site, body!, { path, overwrite: input.overwrite, existing: ctx.site.media(path), createdAt: ctx.site.iso() });
    const item = input.alt === undefined ? stored : withAlt(stored, input.alt, ctx.site.settings());
    ctx.site.putMedia(ctx.actor.name, item);
    if (item.replaced) await dropUnneededOriginals(ctx.platform, ctx.site);
    ctx.platform.sizes.came(ctx.site, item);
    return { ...item, src: `/media/${item.path}` };
  },
});

/** Parts of an unfinished chunked upload: `sites/<slug>/uploads/<upload id>/<part index, 4 digits>`. */
const uploadPrefix = (slug: string, id: string) => `sites/${slug}/uploads/${id}/`;
const UPLOAD_TTL_MS = 24 * 3600_000;

/** An upload that nobody finished with done:true, part by part: a file that is read and not kept. undefined: there is none. */
export async function uploadedParts(platform: Platform, slug: string, id: string): Promise<{ read(): AsyncGenerator<Uint8Array>; drop(): Promise<void> } | undefined> {
  const { blob } = platform.ports, keys = await blob.list(uploadPrefix(slug, id));
  return keys.length ? {
    async *read() { for (const k of keys) yield (await blob.get(k))!.body; },
    async drop() { for (const k of keys) await blob.delete(k); },
  } : undefined;
}

/** Remove parts of uploads started more than a day ago (the id starts with its start time in base 36). */
async function dropStaleUploads(platform: Platform, slug: string, now: number): Promise<void> {
  const keys = await platform.ports.blob.list(`sites/${slug}/uploads/`);
  for (const k of keys) {
    const id = k.split('/')[3] ?? '';
    const t = parseInt(/^up([0-9a-z]+)-/.exec(id)?.[1] ?? '', 36);
    if (!Number.isFinite(t) || now - t > UPLOAD_TTL_MS) await platform.ports.blob.delete(k);
  }
}

define({
  name: 'media.uploadChunk', title: 'Upload a big media file in parts', scope: 'content', write: true,
  description: 'For files on your machine that are too big for one request: split the file bytes into parts of at most 4 MB, send each part as base64 with index 0, 1, 2… The first call (no upload id) returns {upload}; send it with every next part. The last part carries done:true plus path (and alt, overwrite) and returns the stored media item, like media.upload. Parts can be re-sent (same index replaces). Unfinished uploads are deleted after 24 hours. Max 15 MB per file. The export file of a WordPress website, for import.wordpress, is sent without done:true; the upload id then stands for it.',
  input: o({
    upload: z.string().regex(/^up[0-9a-z]+-[0-9a-f]{12}$/).optional().describe('Upload id returned by the first part; omit on the first part.'),
    index: z.number().int().min(0).max(63).describe('Part number, starting at 0.'),
    data: z.string().min(1).describe('This part of the file as base64 (at most 4 MB of bytes).'),
    done: z.boolean().default(false).describe('true on the last part: assemble and store the file.'),
    path: z.string().max(300).optional().describe('Media path, required with done:true, e.g. "menu/price-menu.pdf".'),
    alt: altInput.optional().describe('Alt text: a string (default locale) or {"en":"…","vi":"…"}.'),
    overwrite: z.boolean().default(false),
  }),
  example: { index: 0, data: '<base64 of bytes 0..4194303>' },
  async run(ctx, input) {
    const platform = ctx.platform, slug = ctx.site.slug;
    let part: Uint8Array;
    try { part = base64Decode(input.data); } catch { fail('invalid_base64', 'data is not valid base64.', 'Send the bytes of this part as base64.', 'data'); }
    if (part!.length > MAX_PART_BYTES) fail('part_too_large', `A part may carry at most ${MAX_PART_BYTES} bytes (this one has ${part!.length}).`, 'Split the file into smaller parts.', 'data');
    if (!input.upload && input.index !== 0) fail('upload_required', 'Parts after the first need the upload id.', 'Send the upload value returned by the part with index 0.', 'upload');
    const now = platform.now().getTime();
    const upload = input.upload ?? `up${now.toString(36)}-${randomHex(6)}`;
    if (!input.upload) await dropStaleUploads(platform, slug, now);
    else if (!(await platform.ports.blob.list(uploadPrefix(slug, upload))).length && input.index !== 0) fail('upload_not_found', `No upload "${upload}" (it may have expired after 24 hours).`, 'Start again with index 0 and no upload id.', 'upload');
    await platform.ports.blob.put(uploadPrefix(slug, upload) + String(input.index).padStart(4, '0'), part!);
    const keys = await platform.ports.blob.list(uploadPrefix(slug, upload));
    if (!input.done) return { upload, received: keys.length, next: input.index + 1 };
    if (!input.path) fail('path_required', 'The last part (done:true) needs path.', 'Send path, e.g. "menu/price-menu.pdf".', 'path');
    if (!validMediaPath(input.path!)) fail('bad_path', `Media path "${input.path}" is not valid.`, 'Use letters, digits, . _ - and up to 4 folders, e.g. "gallery/shop-01.jpg".', 'path');
    // One part at a time into one buffer: a runtime with little memory should not hold the file twice.
    const whole = new Uint8Array(Math.min(keys.length * MAX_PART_BYTES, MAX_MEDIA_BYTES));
    let size = 0;
    for (let i = 0; i < keys.length; i++) {
      const key = uploadPrefix(slug, upload) + String(i).padStart(4, '0');
      if (keys[i] !== key) fail('part_missing', `Part ${i} of upload "${upload}" is missing.`, `Send the part with index ${i}, then the last part again with done:true.`, 'index');
      const bytes = (await platform.ports.blob.get(key))!.body;
      if (size + bytes.length > MAX_MEDIA_BYTES) fail('too_large', `The file is larger than ${MAX_MEDIA_BYTES} bytes (15 MB).`, 'Resize or compress it first.', 'data', { max: MAX_MEDIA_BYTES });
      whole.set(bytes, size);
      size += bytes.length;
    }
    const body = whole.subarray(0, size);
    if (input.overwrite && !ctx.actor.scopes.some((s) => s === 'publish' || s === 'admin')) fail('forbidden', 'Overwriting media needs scope "publish".', 'Upload under a new path instead.', 'overwrite');
    const stored = await storeMedia(platform, ctx.site, body, { path: input.path!, overwrite: input.overwrite, existing: ctx.site.media(input.path!), createdAt: ctx.site.iso() });
    const item = input.alt === undefined ? stored : withAlt(stored, input.alt, ctx.site.settings());
    ctx.site.putMedia(ctx.actor.name, item);
    if (item.replaced) await dropUnneededOriginals(platform, ctx.site);
    for (const k of keys) await platform.ports.blob.delete(k);
    platform.sizes.came(ctx.site, item);
    return { ...item, src: `/media/${item.path}`, parts: keys.length };
  },
});

define({
  name: 'media.list', title: 'List media', scope: 'read',
  description: 'The files of the draft by path. q: text in the path or an alt text. Page with offset/limit (next = offset of the next page or null).',
  input: o({ q: z.string().max(80).optional(), limit: z.number().int().min(1).max(1000).default(200), offset: z.number().int().min(0).default(0) }),
  run(ctx, input) {
    const q = input.q?.toLowerCase(), { offset, limit } = input;
    const found = q ? ctx.site.mediaList().filter((m) => m.path.toLowerCase().includes(q) || [m.alt ?? '', ...Object.values(m.alts ?? {})].some((a) => a.toLowerCase().includes(q))) : undefined;
    const total = found?.length ?? ctx.site.mediaCount(), media = found?.slice(offset, offset + limit) ?? ctx.site.mediaList(limit, offset);
    return { total, offset, limit, next: offset + media.length < total ? offset + media.length : null, media: media.map((m) => ({ ...m, src: `/media/${m.path}` })) };
  },
});

define({
  name: 'media.update', title: 'Set alt text of a media file', scope: 'content', write: true,
  description: 'Alt text used when an <img> has no alt, in the page locale. alt: a string sets the text for `locale` (default: the site default locale), or {"en":"…","vi":"…"} sets several; "" removes a locale\'s text. Locales without their own text use the default-locale text.',
  input: o({ path: z.string(), alt: altInput, locale: localeStr.optional().describe('Locale of a string alt (default: the site default locale).') }),
  example: { path: 'shop/counter.jpg', alt: { en: 'Counter with fresh bread', vi: 'Quầy bán bánh mì mới ra lò' } },
  run(ctx, input) {
    const m = ctx.site.media(input.path);
    if (!m) fail('media_not_found', `No media "${input.path}".`, 'List media with media.list.', 'path');
    if (input.locale && typeof input.alt !== 'string') fail('invalid_input', 'locale goes with a string alt only.', 'Send {"alt":"…","locale":"vi"} or {"alt":{"vi":"…"}}.', 'locale');
    const next = withAlt(m!, input.alt, ctx.site.settings(), input.locale);
    ctx.site.putMedia(ctx.actor.name, next);
    return next;
  },
});

define({
  name: 'media.delete', title: 'Delete a media file', scope: 'publish', write: true,
  description: 'Removes the record from the draft. The file stays in storage, because a published snapshot or an undo may need it.',
  input: o({ path: z.string() }),
  run(ctx, input) {
    if (!ctx.site.media(input.path)) fail('media_not_found', `No media "${input.path}".`, 'List media with media.list.', 'path');
    ctx.site.deleteMedia(ctx.actor.name, input.path);
    return { deleted: input.path };
  },
});
