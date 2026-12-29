// The files that a product is sold with: its versions, how a file comes in part by part, and how it goes out piece by piece. They are no media: nobody gets one but the
// buyer of an order (shop-link.ts), so there is no address under /media/, no publish and no static copy that has them.
//
// A file is never whole in memory. Its parts stay as they came, at sites/<slug>/products/<file id>/<number>, and the row in product_files knows their sizes. A part is stored
// first and noted afterwards, so whatever is cut off in between comes again under the same number. What goes away gets a time (expires_at), and only then its parts: a stop in
// the middle leaves nothing behind that nobody would clean up.
import { fail } from './errors.js';
import { MAX_PART_BYTES } from './media.js';
import type { Platform } from './platform.js';
import type { ByteRange, SiteDb } from './ports.js';
import type { Localized } from './schema.js';
import { sha256Add, sha256Of } from './sha256.js';
import type { Site } from './site.js';
import { randomHex, withLength } from './util.js';

const MB = 1024 * 1024;
export const MAX_FILE_BYTES = 500 * MB;
export const MAX_FILES = 5;
/** Parts of a file. Somebody who sends 250 KB at a time gets a whole one in. */
export const MAX_PARTS = 2000;
/** An upload that nobody goes on with is kept for so long. */
export const UPLOAD_MS = 24 * 3600_000;
/** So much of a file is read at a time while it goes out. A part on Workers is stored in rows of this size. */
const PIECE = MB;

export const VERSION_STATUSES = ['draft', 'released', 'withdrawn'] as const;
export type VersionStatus = (typeof VERSION_STATUSES)[number];
interface VersionRow { id: string; product: string; label: string; notes: string; status: VersionStatus; released_at: string | null; created_at: string; updated_at: string }
interface FileRow { id: string; version: string; name: string; size: number; parts: string; hash: string; sha: string | null; source: string | null; created_at: string; expires_at: string | null }
/** `parts`: the size of each stored part. `sha`: null while it is still coming. */
export interface ProductFile { id: string; version: string; name: string; size: number; parts: number[]; hash: string; sha: string | null; source: string | null; expiresAt: string | null }
/** `files`: those that are complete, by name. */
export interface Version { id: string; product: string; label: string; notes: Localized; status: VersionStatus; releasedAt: string | null; createdAt: string; updatedAt: string; files: ProductFile[]; coming: ProductFile[] }

const fileFromRow = (r: FileRow): ProductFile => ({ id: r.id, version: r.version, name: r.name, size: r.size, parts: JSON.parse(r.parts) as number[], hash: r.hash, sha: r.sha, source: r.source, expiresAt: r.expires_at });
/** What is on its way out is no file any more. */
const HERE = '(expires_at IS NULL OR expires_at>?)';

function versionFromRow(site: Site, r: VersionRow): Version {
  const files = site.db.all<FileRow>(`SELECT * FROM product_files WHERE version=? AND ${HERE} ORDER BY name`, r.id, site.iso()).map(fileFromRow);
  return { id: r.id, product: r.product, label: r.label, notes: JSON.parse(r.notes) as Localized, status: r.status, releasedAt: r.released_at, createdAt: r.created_at, updatedAt: r.updated_at, files: files.filter((f) => f.sha), coming: files.filter((f) => !f.sha) };
}
/** The newest first: by the moment of the release, and before all of them what has none yet. */
const NEWEST = 'ORDER BY released_at IS NOT NULL, released_at DESC, created_at DESC, rowid DESC';
export const versionsOf = (site: Site, product: string, status?: VersionStatus): Version[] =>
  site.db.all<VersionRow>(`SELECT * FROM product_versions WHERE product=? AND (? IS NULL OR status=?) ${NEWEST}`, product, status ?? null, status ?? null).map((r) => versionFromRow(site, r));
export const versionOf = (site: Site, product: string, label: string): Version | undefined => { const r = site.db.get<VersionRow>('SELECT * FROM product_versions WHERE product=? AND label=?', product, label); return r && versionFromRow(site, r); };
export const hasReleased = (db: SiteDb, product: string, but = ''): boolean => !!db.get("SELECT id FROM product_versions WHERE product=? AND status='released' AND id<>? LIMIT 1", product, but);

/** What everybody may read of a version on a page: no file and no size. */
export interface PublicVersion { label: string; date: string; notes: Localized }
/** The released versions of all products, the newest first, for the pages. */
export function publicVersions(site: Site): Map<string, PublicVersion[]> {
  const out = new Map<string, PublicVersion[]>();
  for (const r of site.db.all<VersionRow>(`SELECT * FROM product_versions WHERE status='released' ${NEWEST}`)) {
    const list = out.get(r.product) ?? [];
    if (list.length < 50) list.push({ label: r.label, date: r.released_at!, notes: JSON.parse(r.notes) as Localized });
    out.set(r.product, list);
  }
  return out;
}

export function putVersion(site: Site, product: string, label: string, notes?: Localized): Version {
  const at = site.iso();
  site.db.run(`INSERT INTO product_versions(id, product, label, notes, created_at, updated_at) VALUES(?,?,?,?,?,?)
    ON CONFLICT(product, label) DO UPDATE SET notes=CASE WHEN ? THEN excluded.notes ELSE notes END, updated_at=excluded.updated_at`, `ver_${randomHex(12)}`, product, label, JSON.stringify(notes ?? ''), at, at, notes === undefined ? 0 : 1);
  return versionOf(site, product, label)!;
}
/** A version that comes back has the moment of its first release: whoever could have it then has it again. */
export const setStatus = (site: Site, v: Version, status: VersionStatus): void => { site.db.run('UPDATE product_versions SET status=?, released_at=CASE WHEN ? THEN COALESCE(released_at, ?) ELSE released_at END, updated_at=? WHERE id=?', status, status === 'released' ? 1 : 0, site.iso(), site.iso(), v.id); };

/** These files go: nobody gets them from now on, and dropExpired frees their storage. */
const expire = (site: Site, where: string, ...params: string[]): void => { site.db.run(`UPDATE product_files SET expires_at=? WHERE ${where}`, site.iso(), ...params); };
export function removeVersion(site: Site, id: string): void {
  expire(site, 'version=?', id);
  site.db.run('DELETE FROM product_versions WHERE id=?', id);
}
export function removeVersionsOf(site: Site, product: string): void {
  for (const v of versionsOf(site, product)) removeVersion(site, v.id);
}
export const removeFile = (site: Site, v: Version, name: string): void => expire(site, 'version=? AND name=?', v.id, name);

const prefix = (slug: string, file: string) => `sites/${slug}/products/${file}/`;
const partKey = (slug: string, file: string, nr: number) => prefix(slug, file) + String(nr).padStart(5, '0');

/** Free the storage of everything whose time is over: first the parts, then the row that knows of them. */
export async function dropExpired(platform: Platform, slug: string): Promise<void> {
  const { blob } = platform.ports, now = platform.now().toISOString();
  for (const { id } of platform.site(slug).db.all<{ id: string }>('SELECT id FROM product_files WHERE expires_at<=?', now)) {
    for (const key of await blob.list(prefix(slug, id))) await blob.delete(key);
    // Somebody may have gone on with an upload that was about to end: its parts are gone, so it is too.
    platform.site(slug).db.run('DELETE FROM product_files WHERE id=?', id);
  }
}
export const nextExpiry = (db: SiteDb): string | null => db.get<{ at: string | null }>('SELECT MIN(expires_at) AS at FROM product_files WHERE expires_at IS NOT NULL')?.at ?? null;

// ---------- in ----------

/** Files of a released version stay what buyers have: their SHA-256 is on the receipt. */
export function mustChange(v: Version | undefined): void {
  if (v?.status === 'released') fail('version_released', `Version ${v.label} is released, so its files stay as they are.`, 'Put changed files into a new version, with another label. To repair this one, withdraw it first with products.versions.withdraw.', 'version');
}
/** The upload of a file that is not complete yet. */
export const comingFile = (v: Version | undefined, name: string): ProductFile | undefined => v?.coming.find((f) => f.name === name);

/** Begin a file. One of the same name that was not complete goes; a complete one stays until the new one is. */
export function beginFile(site: Site, product: string, label: string, name: string, source: object | null = null): ProductFile {
  const was = versionOf(site, product, label);
  mustChange(was);
  const v = was ?? putVersion(site, product, label), names = new Set([...v.files, ...v.coming].map((f) => f.name));
  if (!names.has(name) && names.size >= MAX_FILES) fail('too_many_files', `Version ${label} has ${MAX_FILES} files already, the most there can be.`, `Take one out first: products.versions.set with removeFiles. It has ${[...names].join(', ')}.`, 'file');
  expire(site, 'version=? AND name=? AND sha IS NULL', v.id, name);
  const id = `file_${randomHex(12)}`;
  site.db.run('INSERT INTO product_files(id, version, name, source, created_at, expires_at) VALUES(?,?,?,?,?,?)', id, v.id, name, source && JSON.stringify(source), site.iso(), new Date(Date.parse(site.iso()) + UPLOAD_MS).toISOString());
  return comingFile(versionOf(site, product, label), name)!;
}

/** Refuses a part that cannot be one. */
export function checkPart(bytes: Uint8Array): void {
  if (!bytes.length) fail('empty_file', 'This part is empty.', 'Send the bytes of the file.', 'data');
  if (bytes.length > MAX_PART_BYTES) fail('part_too_large', `A part may carry at most ${MAX_PART_BYTES} bytes (this one has ${bytes.length}).`, 'Split the file into smaller parts.', 'data');
}
/** Whether these are the bytes of a part that is stored already. */
export async function isStored(platform: Platform, slug: string, f: ProductFile, nr: number, bytes: Uint8Array): Promise<boolean> {
  const there = f.parts[nr] === bytes.length ? await platform.ports.blob.get(partKey(slug, f.id, nr)) : null;
  return !!there && there.body.length === bytes.length && there.body.every((x, i) => x === bytes[i]);
}

/** Store the next part of a file. The caller holds the write lock of the site, so that nobody else puts one under the same number. */
export async function addPart(platform: Platform, slug: string, f: ProductFile, bytes: Uint8Array): Promise<ProductFile> {
  checkPart(bytes);
  if (f.size + bytes.length > MAX_FILE_BYTES) tooBig();
  if (f.parts.length >= MAX_PARTS) fail('too_large', `A file may come in at most ${MAX_PARTS} parts.`, `Begin again with index 0 and larger parts, up to ${MAX_PART_BYTES} bytes each.`, 'data');
  await platform.ports.blob.put(partKey(slug, f.id, f.parts.length), bytes);
  const site = platform.site(slug), parts = [...f.parts, bytes.length], hash = sha256Add(f.hash, bytes), expiresAt = new Date(platform.now().getTime() + UPLOAD_MS).toISOString();
  const noted = site.db.run('UPDATE product_files SET size=?, parts=?, hash=?, expires_at=? WHERE id=? AND parts=? AND sha IS NULL', f.size + bytes.length, JSON.stringify(parts), hash, expiresAt, f.id, JSON.stringify(f.parts)).changes;
  if (!noted) fail('upload_not_found', 'This upload has ended meanwhile, or somebody else goes on with it.', 'Ask where it stands with the same call without index and data.', 'file');
  return { ...f, size: f.size + bytes.length, parts, hash, expiresAt };
}
export const tooBig = (): never => fail('too_large', `A file may have at most ${MAX_FILE_BYTES / MB} MB.`, 'Pack it smaller, or split it into several files of the version.', 'file', { max: MAX_FILE_BYTES });

/** The file is complete: from now on it is one of its version, in place of the one with the same name before. */
export function finishFile(site: Site, f: ProductFile, wanted?: string): ProductFile {
  const sha = sha256Of(f.hash);
  if (wanted && wanted !== sha) fail('checksum_mismatch', `The file that arrived has the SHA-256 ${sha}, not ${wanted}.`, 'Something changed on the way, or while the file was read. Send it again from the beginning, with index 0.', 'sha256', { next: 0 });
  site.db.transaction(() => {
    expire(site, 'version=? AND name=? AND id<>?', f.version, f.name, f.id);
    site.db.run("UPDATE product_files SET sha=?, hash='', source=NULL, expires_at=NULL WHERE id=?", sha, f.id);
  });
  return { ...f, sha, hash: '', source: null, expiresAt: null };
}

// ---------- out ----------

/** The bytes of a file, or of a range within it, read from its parts a piece at a time while somebody takes them. */
export function sendFile(platform: Platform, slug: string, f: ProductFile, range?: ByteRange): ReadableStream<Uint8Array> {
  const { blob } = platform.ports, end = range ? range.end + 1 : f.size, from = range?.start ?? 0;
  let nr = 0, start = 0, at = from;
  const body = new ReadableStream<Uint8Array>({
    async pull(out) {
      try {
        if (at >= end) return out.close();
        while (at >= start + f.parts[nr]!) start += f.parts[nr++]!;
        // To the end of a row of the storage, of the part or of the range, whichever comes first.
        const inPart = at - start, last = Math.min((Math.floor(inPart / PIECE) + 1) * PIECE, f.parts[nr]!, end - start) - 1, piece = await blob.get(partKey(slug, f.id, nr), { start: inPart, end: last });
        // Deleted while it goes out: break off instead of sending something short.
        if (piece?.body.length !== last + 1 - inPart) throw new Error('the file was deleted while it was being sent');
        out.enqueue(piece.body);
        at += piece.body.length;
        if (at >= end) out.close();
      } catch (e) { out.error(e); }
    },
  }, { highWaterMark: 0 });
  return withLength(body, end - from);
}
