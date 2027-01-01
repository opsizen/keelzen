// What a product is sold with: its versions with their files. Like prices they are no part of the draft. A file comes in as base64 parts, or from an address; scripts/product-upload.mjs
// sends one from a computer with the same parts.
import { z } from 'zod';
import { define, o, type RunCtx, type SlowCtx } from './registry.js';
import { mustProduct } from './shop.js';
import { sayCall } from '../core/calls.js';
import { KzError, fail } from '../core/errors.js';
import { MAX_MEDIA_BYTES, MAX_PART_BYTES } from '../core/media.js';
import { idStr, localized } from '../core/schema.js';
import { sha256Of } from '../core/sha256.js';
import {
  MAX_FILES, MAX_FILE_BYTES, addPart, beginFile, checkPart, comingFile, dropExpired, finishFile, hasReleased, isStored, mustChange, putVersion, removeFile, removeVersion, setStatus, tooBig, versionOf, versionsOf, type ProductFile, type Version,
} from '../core/shop-files.js';
import { isTest } from '../core/shop.js';
import { base64Decode, tryDecode } from '../core/util.js';

const label = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._+-]{0,39}$/, 'Letters, digits, . _ + and -, up to 40 characters, like "1.4.0".').describe('The label that buyers read, like "1.4.0".');
/** What every system can store under this name, and what stands in an address and in a header as it is. */
const goodName = (s: string): boolean => !/[\\/:*?"<>|\u0000-\u001f\u007f\u200e\u200f\u202a-\u202e\u2066-\u2069]|^[.\s]|[.\s]$/.test(s) && !/\p{Cs}/u.test(s);
const fileName = z.string().min(1).max(150).refine(goodName, 'A file name without a folder and without \\ / : * ? " < > |, like "theme-1.4.0.zip".').describe('The name under which the buyer gets it, like "theme-1.4.0.zip".');
const notes = localized.refine((x) => (typeof x === 'string' ? [x] : Object.values(x)).every((s) => s.length <= 5000), 'Notes have at most 5,000 characters in each language.');
const MB = 1024 * 1024;

const fileView = (f: ProductFile) => ({ file: f.name, size: f.size, sha256: f.sha });
const versionView = (v: Version) => ({
  version: v.label, status: v.status, releasedAt: v.releasedAt, notes: v.notes, files: v.files.map(fileView),
  uploads: v.coming.map((f) => ({ file: f.name, received: f.size, next: f.parts.length, until: f.expiresAt, ...(f.source ? { from: (JSON.parse(f.source) as Source).url } : {}) })), createdAt: v.createdAt, updatedAt: v.updatedAt,
});
function mustVersion(ctx: RunCtx, product: string, version: string): Version {
  mustProduct(ctx, product, 'product');
  return versionOf(ctx.site, product, version) ?? fail('version_not_found', `The product "${product}" has no version "${version}".`, `List them with ${sayCall('products.versions.list', { product })}.`, 'version');
}
/** A product on sale without a released version would take money for nothing. */
function mayGo(ctx: RunCtx, v: Version): void {
  if (v.status !== 'released' || !mustProduct(ctx, v.product).onSale || hasReleased(ctx.site.db, v.product, v.id)) return;
  fail('version_needed', `The product "${v.product}" is on sale, and ${v.label} is its only released version: buyers would get nothing.`, `Release another version first, or take the product off sale with ${sayCall('products.set', { id: v.product, onSale: false })}.`, 'version');
}

define({
  name: 'products.versions.list', title: 'List the versions of a product', scope: 'read',
  description: 'Every version of a product, the newest first: label, status (draft and withdrawn: no buyer gets it; released), notes, and its files with size and SHA-256. uploads: files that are not complete yet, with the number of the next part. emails: next is how many buyers get an email when this version is released now with notify:true, so tell the owner that number first; sent, waiting and failed say how the emails about it went. size: what all of it takes in the storage, in bytes.',
  input: o({ product: idStr }),
  example: { product: 'theme' },
  run(ctx, { product }) {
    mustProduct(ctx, product, 'product');
    const all = versionsOf(ctx.site, product), { mails } = ctx.platform, buyers = mails.buyersOf(ctx.site, product);
    return { product, versions: all.map((v) => ({ ...versionView(v), emails: mails.noticeState(ctx.site, v, buyers) })), size: all.flatMap((v) => [...v.files, ...v.coming]).reduce((n, f) => n + f.size, 0) };
  },
});

define({
  name: 'products.versions.set', title: 'Create or change a version', scope: 'publish', write: true,
  description: `Makes a draft version of a product, or changes its notes, also after the release. notes: plain text for buyers and for <kz-slot name="product" of="…" show="versions">; lines that begin with "- " become a list. May be localized. removeFiles: names of files that the version loses, not possible while it is released. A version has one to ${MAX_FILES} files: products.versions.upload or products.versions.fetch.`,
  input: o({ product: idStr, version: label, notes: notes.optional(), removeFiles: z.array(fileName).min(1).max(MAX_FILES).optional() }),
  example: { product: 'theme', version: '1.4.0', notes: '- New dark colors\n- The menu closes again on phones' },
  async run(ctx, input) {
    mustProduct(ctx, input.product, 'product');
    const { site, platform } = ctx, was = versionOf(site, input.product, input.version);
    for (const name of input.removeFiles ?? []) {
      mustChange(was);
      if (![...was?.files ?? [], ...was?.coming ?? []].some((f) => f.name === name)) fail('file_not_found', `Version ${input.version} has no file "${name}".`, `Its files are ${was?.files.map((f) => f.name).join(', ') || 'none'}.`, 'removeFiles');
    }
    site.db.transaction(() => {
      const v = putVersion(site, input.product, input.version, input.notes);
      for (const name of input.removeFiles ?? []) removeFile(site, v, name);
    });
    if (input.removeFiles) await dropExpired(platform, site.slug);
    return versionView(versionOf(site, input.product, input.version)!);
  },
});

define({
  name: 'products.versions.upload', title: 'Upload a file of a version', scope: 'publish', write: true,
  description: `A file that buyers of the product get, of any type, up to ${MAX_FILE_BYTES / MB} MB. It is no media: it has no public address. Send it in parts of at most ${MAX_PART_BYTES} bytes, as base64 in data, with index 0, 1, 2…, and done:true with the last one. Each answer has next, the index of the part that is expected now. After an error or a break call it without index and data: received and next say where to go on, and sha256 is that of the bytes so far. Index 0 always begins again. An upload that nobody goes on with is gone after 24 hours. Send sha256 of the whole file with done:true and Keelzen refuses a file that changed on the way. The version is made when it is not there; one that is released keeps its files. From the internet: products.versions.fetch. From a computer: npm run product:upload.`,
  input: o({
    product: idStr, version: label, file: fileName, index: z.number().int().min(0).optional(), data: z.string().optional().describe('The bytes of this part as base64.'), done: z.boolean().default(false),
    sha256: z.string().regex(/^[0-9a-f]{64}$/, 'The SHA-256 as 64 small hexadecimal digits.').optional().describe('Of the whole file, with done:true.'),
  }),
  example: { product: 'theme', version: '1.4.0', file: 'theme-1.4.0.zip', index: 0, data: 'UEsDBAoAAAAA…', done: true },
  async run(ctx, input) {
    mustProduct(ctx, input.product, 'product');
    const { site, platform } = ctx, { slug } = site, { product, version, file, index, done } = input;
    const now = () => versionOf(platform.site(slug), product, version), was = now(), ready = was?.files.find((f) => f.name === file);
    const state = (f?: ProductFile) => ({ product, version, file, done: false, next: f?.parts.length ?? 0, received: f?.size ?? 0, sha256: f ? sha256Of(f.hash) : null });
    const whole = (f: ProductFile) => ({ product, version, ...fileView(f), done: true });
    let f = comingFile(was, file);
    if (input.data === undefined && !done) {
      if (index !== undefined) fail('field_required', 'The part has no data.', 'Send its bytes as base64 in data, or leave index out to ask where the upload stands.', 'data');
      return f || !ready ? state(f) : whole(ready);
    }
    // The answer to the last part got lost, and it is sent again.
    if (!f && ready && done && input.sha256 === ready.sha) return whole(ready);
    mustChange(was);
    const none = (): never => fail('upload_not_found', `There is no unfinished upload of "${file}" (it is gone 24 hours after the last part).`, 'Begin with index 0.', 'index', { next: 0 });
    if (input.data !== undefined) {
      if (index === undefined) return fail('field_required', 'The part has no index.', `Send index: ${f?.parts.length ?? 0}.`, 'index', { next: f?.parts.length ?? 0 });
      let bytes: Uint8Array;
      try { bytes = base64Decode(input.data); } catch { return fail('invalid_base64', 'data is not valid base64.', 'Send the bytes of this part as base64.', 'data'); }
      checkPart(bytes);
      if (index === 0) f = await addPart(platform, slug, site.db.transaction(() => beginFile(site, product, version, file)), bytes);
      else if (!f) return none();
      else if (index === f.parts.length) f = await addPart(platform, slug, f, bytes);
      else if (index !== f.parts.length - 1 || !(await isStored(platform, slug, f, index, bytes))) return fail('wrong_part', `Part ${index} is not the next one: ${f.parts.length} is.`, `Go on with index ${f.parts.length}, or begin again with index 0.`, 'index', { next: f.parts.length });
      if (index === 0) await dropExpired(platform, slug);
    }
    if (!f) return none();
    if (!done) return state(f);
    const stored = finishFile(platform.site(slug), f, input.sha256);
    await dropExpired(platform, slug);
    return whole(stored);
  },
});

/** Where a file comes from, stored beside it. `mark`: what says that it is still the same one there (ETag, or the time of its last change). */
interface Source { url: string; mark: string; total: number }
/** Parts of one call, so that it ends before whoever has asked gives up, and before a Worker may ask no more. */
const CALL_PARTS = 8, CALL_MS = 20_000;

function httpsUrl(raw: string): string {
  let u: URL | undefined;
  try { u = new URL(raw); } catch { /* below */ }
  if (u?.protocol !== 'https:') return fail('url_not_https', 'The file is only fetched from an https address.', 'Send a public address that begins with https://.', 'url');
  u.hash = '';
  return u.href;
}

define({
  name: 'products.versions.fetch', title: 'Fetch a file of a version from an address', scope: 'publish', write: true, slow: true, openWorld: true,
  description: `Like products.versions.upload, from a public https address that needs no sign-in (internal ones are blocked). It takes some parts per call: while the answer has done:false, call again with the input in next. After an error the same call goes on where it stopped. The address has to know ranges (Range requests, like most storage does); one that does not works up to ${MAX_MEDIA_BYTES / MB} MB. file: the name for the buyer; default: the last part of the address.`,
  input: o({ product: idStr, version: label, url: z.string().max(2000), file: fileName.optional() }),
  example: { product: 'theme', version: '1.4.0', url: 'https://files.example.com/theme-1.4.0.zip' },
  async run(given, input) {
    const ctx = given as SlowCtx, { platform, site: { slug } } = ctx, { product, version } = input, { fetcher } = platform.ports;
    mustProduct(ctx, product, 'product');
    const url = httpsUrl(input.url), last = new URL(url).pathname.split('/').pop()!, file = input.file ?? tryDecode(last) ?? last;
    if (!fileName.safeParse(file).success) fail('field_required', 'The address does not end with a file name.', 'Send the name for the buyer as "file", like "theme-1.4.0.zip".', 'file');
    const now = () => versionOf(platform.site(slug), product, version), until = Date.now() + CALL_MS;
    const sourceOf = (f: ProductFile | undefined) => (f?.source ? JSON.parse(f.source) as Source : undefined);
    mustChange(now());
    let f = comingFile(now(), file);
    // What is there of another address, or of an upload, is no beginning of this one.
    if (sourceOf(f)?.url !== url) f = undefined;
    /** Under the write lock, like every part: somebody may send the same file at this moment. */
    const store = (source: Source, parts: Uint8Array[]) => platform.withLock(slug, async () => {
      mustProduct({ ...ctx, site: platform.site(slug) }, product, 'product');
      mustChange(now());
      if (!f) f = platform.site(slug).db.transaction(() => beginFile(platform.site(slug), product, version, file, source));
      for (const part of parts) f = await addPart(platform, slug, f, part);
      if (f.size === source.total) f = finishFile(platform.site(slug), f);
      await dropExpired(platform, slug);
    });
    const tooLong = () => fail('no_ranges', `The address sends the file only as a whole, and it is larger than ${MAX_MEDIA_BYTES / MB} MB.`, 'Put it where parts of a file can be asked for (Range requests), like most storage and release pages do, or send it from a computer with npm run product:upload.', 'url');
    for (let n = 0; n < CALL_PARTS && Date.now() < until; n++) {
      const from: number = f?.size ?? 0, to = from + MAX_PART_BYTES - 1, was = sourceOf(f);
      const r = await fetcher.safeFetch(url, { headers: { range: `bytes=${from}-${to}`, 'accept-encoding': 'identity' }, maxBytes: MAX_MEDIA_BYTES, maxRedirects: 3, timeoutMs: 60_000, field: 'url' })
        .catch((e) => { if (e instanceof KzError && e.code === 'too_large') return tooLong(); throw e; });
      if (new URL(r.url).protocol !== 'https:') fail('url_not_https', 'The address leads on to one without https.', 'Send an address that stays on https.', 'url');
      const mark = r.headers.etag ?? r.headers['last-modified'] ?? '';
      if (r.status === 200) {
        // The whole file, and small enough. Whatever was there before goes.
        if (!r.body.length) fail('empty_file', 'The address answers with an empty file.', 'Check that it opens the file itself, without signing in.', 'url');
        f = undefined;
        await store({ url, mark, total: r.body.length }, Array.from({ length: Math.ceil(r.body.length / MAX_PART_BYTES) }, (_, i) => r.body.subarray(i * MAX_PART_BYTES, (i + 1) * MAX_PART_BYTES)));
      } else {
        const [, start, end, total] = (/^bytes (\d+)-(\d+)\/(\d+)$/.exec(r.headers['content-range'] ?? '') ?? []).map(Number) as [unknown, number, number, number];
        const changed = !!f && (r.status === 416 || (r.status === 206 && (was!.total !== total || was!.mark !== mark)));
        // It is another file by now, so its beginning has to come again.
        if (changed) { f = undefined; continue; }
        if (r.status !== 206) fail('fetch_failed', `The address answered HTTP ${r.status}.`, 'Check that it opens the file itself in a browser where nobody is signed in. Then call it again: it goes on where it stopped.', 'url');
        if (total > MAX_FILE_BYTES) tooBig();
        if (start !== from || end !== Math.min(to, total - 1) || r.body.length !== end - start + 1) fail('fetch_failed', 'The address answered with another part of the file than the one that was asked for.', 'Send the file from a computer with npm run product:upload, or put it at another address.', 'url');
        await store({ url, mark, total }, [r.body]);
      }
      if (f?.sha) return { product, version, ...fileView(f), done: true };
    }
    return { product, version, file, done: false, received: f?.size ?? 0, size: sourceOf(f)?.total ?? null, next: { cmd: 'products.versions.fetch', input: { product, version, url: input.url, ...(input.file ? { file } : {}) } } };
  },
});

define({
  name: 'products.versions.release', title: 'Release a version', scope: 'publish', write: true, atomic: true, openWorld: true,
  description: 'From now on every buyer gets it whose updates have not ended: updateMonths of the product, from the payment on. New buyers get all released versions. Counts AT ONCE, without a publish, so show the notes to the owner first. The files stay as they are from now on; the notes can change. notify:true WRITES TO CUSTOMERS: every buyer who has a right to this version gets one email with the notes and the private link, but nobody whose order was refunded or who wants no such emails. ASK THE OWNER before that, with the number that products.versions.list gives as emails.next, and tell them that these buyers read on the page of their order that an email comes when there is a new version: notify:true keeps that promise; notified in the answer is how many get one. They go out in small groups, and over some days when the email service takes only so many a day. notify:false writes to nobody, and stops what still waits about this version. A version that was withdrawn comes back with the moment of its first release, and nobody gets a second email about it.',
  input: o({ product: idStr, version: label, notify: z.boolean().describe('true: write to the buyers. false: write to nobody.') }),
  example: { product: 'theme', version: '1.4.0', notify: false },
  run(ctx, input) {
    const v = mustVersion(ctx, input.product, input.version), what = { product: v.product, version: v.label };
    if (v.coming.length) fail('upload_unfinished', `The upload of "${v.coming[0]!.name}" is not finished.`, `Finish it, or take it out: ${sayCall('products.versions.set', { ...what, removeFiles: [v.coming[0]!.name] })}.`, 'version');
    if (!v.files.length) fail('version_empty', `Version ${v.label} has no file.`, 'Add one with products.versions.upload or products.versions.fetch, or on a computer with npm run product:upload.', 'version');
    setStatus(ctx.site, v, 'released');
    const now = versionOf(ctx.site, v.product, v.label)!, { mails, shop } = ctx.platform, to = input.notify ? mails.recipients(ctx.site, now) : [];
    const wrong = to.some((b) => !isTest(b.mode)) ? shop.mailObstacle(ctx.site) : undefined;
    if (wrong) fail('email_required', `The buyers cannot be written to, so the version is not released: ${wrong.message}`, `${wrong.fix} Or release it with notify:false.`, 'notify', { why: wrong.why });
    if (input.notify) mails.announce(ctx.site, now, to); else mails.hush(ctx.site, now);
    return { ...versionView(now), notified: to.length, emails: mails.noticeState(ctx.site, now) };
  },
});

define({
  name: 'products.versions.withdraw', title: 'Withdraw a version', scope: 'publish', write: true, atomic: true, openWorld: true,
  description: 'Nobody gets it any more, also not who has bought it: for a version with a bad fault. Its files stay stored; products.versions.release brings it back. Emails about it that still wait do not go out. Refused for the only released version of a product that is on sale.',
  input: o({ product: idStr, version: label }),
  example: { product: 'theme', version: '1.4.0' },
  run(ctx, input) {
    const v = mustVersion(ctx, input.product, input.version);
    mayGo(ctx, v);
    if (v.status === 'released') setStatus(ctx.site, v, 'withdrawn');
    ctx.platform.mails.hush(ctx.site, v);
    return versionView(versionOf(ctx.site, v.product, v.label)!);
  },
});

define({
  name: 'products.versions.delete', title: 'Delete a version', scope: 'publish', write: true,
  description: 'Deletes the version and its files and frees their storage. It has no undo, and buyers do not get it any more: withdraw it when it may come back. Refused for the only released version of a product that is on sale.',
  input: o({ product: idStr, version: label }),
  example: { product: 'theme', version: '1.3.0' },
  async run(ctx, input) {
    const v = mustVersion(ctx, input.product, input.version), { slug } = ctx.site;
    ctx.site.db.transaction(() => { mayGo(ctx, v); removeVersion(ctx.site, v.id); ctx.platform.mails.hush(ctx.site, v); });
    await dropExpired(ctx.platform, slug);
    return { deleted: v.label, freed: [...v.files, ...v.coming].reduce((n, f) => n + f.size, 0) };
  },
});
