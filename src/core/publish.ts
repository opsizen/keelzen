// Publish = immutable snapshot + "published" pointer. Every record of the draft is stored once in content-addressed
// `objects` (sha256 of stable JSON), and a snapshot row holds the manifest key → hash. Rows stay small (Durable Object
// SQLite caps a value at 2 MB) and unchanged records are shared between snapshots. Rollback repoints `meta.published`.
import { sha256Hex } from './sha256.js';
import { sectionCopy } from './html/ops.js';
import { freeName, sameJson, stableJson } from './util.js';
import { lastRevision, REVISIONS } from './db-schema.js';
import { fail } from './errors.js';
import { hasScope, type Actor } from './instance.js';
import { scriptHash, type SiteScript } from './scripts.js';
import type { SiteFont } from './site-fonts.js';
import { SettingsSchema, TokensSchema, type Entry, type FormDef, type ItemType, type MediaItem, type MenuItem, type Page, type Redirect } from './schema.js';
import { newStep, type ComponentRec, type Site, type SiteData } from './site.js';
import { refGroups, refTargets, uncircled } from './refs.js';
import { changedSince, checkUndo, different, firstWith, inData, inWords, noteRestore, settle, usesLost, withLanguagesOf, type Target } from './undo.js';
import { autoRedirects, buildUrlTable, inLoop, isBack, pathIn, readablePath, routesOf, samePlaces, type Route, type UrlTable } from './urls.js';
import { keyOf, listingIt, useKey, useText, type UsedBy } from './used-on.js';
import { normalizeFormDef } from './forms.js';
import { readStored, storedComponent, storedEntry, storedForm, storedHtml, storedSettings, storedTokens } from './stored.js';

export interface SnapshotInfo { id: number; createdAt: string; actor: string; message: string; records: number; published: boolean }

/** Manifest keys: settings, tokens, page:<id>, section:<id>, component:<name>, menu:<name>:<locale>, form:<id>, type:<id>, entry:<id>, font:<id>, script:<id>, redirects, media. */
type Manifest = Record<string, string>;

const bodyOf = (value: unknown): string => (typeof value === 'string' ? JSON.stringify(value) : stableJson(value));

function putObject(site: Site, value: unknown): string {
  const body = bodyOf(value);
  const hash = sha256Hex(body);
  site.db.run('INSERT OR IGNORE INTO objects(hash, body) VALUES(?, ?)', hash, body);
  return hash;
}

function getObject<T>(site: Site, hash: string): T {
  const row = site.db.get<{ body: string }>('SELECT body FROM objects WHERE hash=?', hash);
  if (!row) fail('snapshot_corrupt', `Snapshot object ${hash.slice(0, 12)} is missing.`, 'Restore the site database from a backup, or publish again from the draft.');
  return JSON.parse(row!.body) as T;
}

/** What a publish captures, by manifest key: published-status pages/entries and only the sections they use. Stores nothing. */
function recordsOf(d: SiteData): Map<string, unknown> {
  const m = new Map<string, unknown>([['settings', d.settings], ['tokens', d.tokens]]);
  const used = new Set<string>();
  for (const p of d.pages) {
    if (p.status !== 'published') continue;
    m.set('page:' + p.id, p);
    for (const s of p.sections) used.add(s);
  }
  for (const e of d.entries) {
    if (e.status !== 'published') continue;
    m.set('entry:' + e.id, e);
    for (const s of e.sections) used.add(s);
  }
  for (const id of [...used].sort()) {
    const html = d.sections.get(id);
    if (html !== undefined) m.set('section:' + id, html);
  }
  for (const [name, c] of d.components) m.set('component:' + name, c);
  for (const [key, items] of d.menus) m.set('menu:' + key, items);
  for (const [id, f] of d.forms) m.set('form:' + id, f);
  for (const [id, t] of d.types) m.set('type:' + id, t);
  for (const [id, f] of d.fonts) m.set('font:' + id, f);
  for (const [id, s] of d.scripts) m.set('script:' + id, s);
  m.set('redirects', d.redirects);
  m.set('media', [...d.media.values()]);
  return m;
}

/** Store the records of the draft; returns their hashes. */
function storeManifest(site: Site, d: SiteData): Manifest {
  const types = () => d.types;
  const stored = (key: string, value: any): unknown => {
    switch (key.split(':')[0]) {
      case 'settings': return storedSettings(value);
      case 'tokens': return storedTokens(value, d.fonts);
      case 'form': return storedForm(value, d.settings.business);
      case 'section': return storedHtml(value, types);
      case 'component': return storedComponent(value, types);
      case 'entry': return storedEntry(value, types);
      case 'type': return site.storedType(key.slice('type:'.length));
      default: return value;
    }
  };
  return Object.fromEntries([...recordsOf(d)].map(([key, value]) => [key, putObject(site, stored(key, value))]));
}

const viewCache = new WeakMap<Site, { key: string; data: SiteData }>();

function manifestOf(site: Site, id: number): { at: string; m: Manifest } {
  const row = site.db.get<{ manifest: string; created_at: string }>('SELECT manifest, created_at FROM snapshots WHERE id=?', id);
  if (!row) fail('snapshot_not_found', `Snapshot ${id} does not exist.`, 'List snapshots with history.list.', 'snapshot');
  return { at: row!.created_at, m: JSON.parse(row!.manifest) as Manifest };
}

const scriptsIn = (site: Site, m: Manifest): Map<string, SiteScript> =>
  new Map(Object.entries(m).filter(([key]) => key.startsWith('script:')).sort(([a], [b]) => (a < b ? -1 : 1)).map(([key, hash]) => [key.slice('script:'.length), getObject<SiteScript>(site, hash)]));

/** Load a snapshot as a renderable view (cached per site for the live snapshot). `scriptsFrom`: the snapshot that its scripts are taken from (rollback). */
export function loadSnapshot(site: Site, id: number, scriptsFrom = id): SiteData {
  const hit = viewCache.get(site);
  const cacheKey = `${id}:${scriptsFrom}`;
  if (hit && hit.key === cacheKey) return hit.data;
  const { at, m } = manifestOf(site, id);
  const d: SiteData = {
    snapshotId: id, at,
    settings: SettingsSchema.parse(readStored('settings', getObject(site, m.settings!))),
    tokens: TokensSchema.parse(readStored('tokens', getObject(site, m.tokens!))),
    pages: [], sections: new Map(), components: new Map(), menus: new Map(), forms: new Map(), types: new Map(), entries: [],
    redirects: m.redirects ? getObject<Redirect[]>(site, m.redirects) : [],
    media: new Map((m.media ? getObject<MediaItem[]>(site, m.media) : []).map((x) => [x.path, x])),
    fonts: new Map(), scripts: scriptsIn(site, scriptsFrom === id ? m : manifestOf(site, scriptsFrom).m), ...(scriptsFrom === id ? {} : { scriptsFrom }),
  };
  for (const [key, hash] of Object.entries(m).sort(([a], [b]) => (a < b ? -1 : 1))) {
    const i = key.indexOf(':');
    if (i < 0) continue;
    const kind = key.slice(0, i), rest = key.slice(i + 1);
    if (kind === 'page') d.pages.push(getObject<Page>(site, hash));
    else if (kind === 'entry') d.entries.push(readStored('entry', getObject(site, hash)));
    else if (kind === 'section') d.sections.set(rest, readStored('section', getObject(site, hash)));
    else if (kind === 'component') d.components.set(rest, readStored('component', getObject(site, hash)));
    else if (kind === 'menu') d.menus.set(rest, getObject<MenuItem[]>(site, hash));
    else if (kind === 'form') d.forms.set(rest, normalizeFormDef(readStored('form', getObject(site, hash)), rest));
    else if (kind === 'type') d.types.set(rest, getObject<ItemType>(site, hash));
    else if (kind === 'font') d.fonts.set(rest, getObject<SiteFont>(site, hash));
  }
  // An older release that published on this database left out the fonts of the site, which it does not know.
  const own = site.fonts();
  for (const role of ['heading', 'body', 'accent'] as const) {
    const id = d.tokens.fonts[role]?.family, font = id && !d.fonts.has(id) && own.get(id);
    if (font) d.fonts.set(id, font);
  }
  d.pages.sort((a, b) => a.locale.localeCompare(b.locale) || a.order - b.order || a.slug.localeCompare(b.slug));
  d.entries.sort((a, b) => a.type.localeCompare(b.type) || a.locale.localeCompare(b.locale) || a.order - b.order || a.title.localeCompare(b.title));
  viewCache.set(site, { key: cacheKey, data: d });
  return d;
}

export const publishedId = (site: Site): number | null => {
  const v = site.meta('published');
  return v ? Number(v) : null;
};

/**
 * meta: the snapshot whose scripts are live. It is another one than `published` after a rollback without admin, and after an older release, which
 * knows no scripts, published or rolled back on this database: what an admin took off the site does not come back with that either.
 */
const LIVE_SCRIPTS = 'published_scripts';
const setLive = (site: Site, id: number, scriptsFrom = id): void => {
  site.setMeta('published', String(id));
  site.setMeta(LIVE_SCRIPTS, String(scriptsFrom));
};

/** The live view, or null when nothing was published yet. */
export function loadPublished(site: Site): SiteData | null {
  const id = publishedId(site);
  return id === null ? null : loadSnapshot(site, id, Number(site.meta(LIVE_SCRIPTS) ?? id));
}

/** The live view when somebody has loaded it and it is still in memory. */
export function loadedLive(site: Site): SiteData | undefined {
  const data = viewCache.get(site)?.data;
  return data && data.snapshotId === publishedId(site) ? data : undefined;
}

/** Redirects that a publish of `draft` adds or changes, because pages moved. */
const movedRedirects = (prev: SiteData | null, draft: SiteData): Redirect[] => (!prev || samePlaces(prev, draft, 'status') ? [] : autoRedirects(buildUrlTable(prev), buildUrlTable(draft), draft.redirects, draft.settings.locales));
/** The draft with those redirects, without writing them. */
const withMoved = (draft: SiteData, moved: Redirect[]): SiteData => (moved.length ? { ...draft, redirects: [...new Map([...draft.redirects, ...moved].map((r) => [r.from, r])).values()] } : draft);
/** What a publish now would make of the draft. Whoever judges or shows it takes this: a link to the old address of a moved page leads on. */
export function nextVersion(site: Site, live = loadPublished(site)): SiteData {
  const draft = site.loadDraft();
  return withMoved(draft, movedRedirects(live, draft));
}

/** The draft as visitors will see it after a publish: without the pages and entries that are drafts, with the redirects of moved pages. */
export function visitorDraft(site: Site): SiteData {
  const draft = nextVersion(site);
  const live = <T extends Page | Entry>(list: T[]) => list.filter((x) => x.status === 'published');
  return { ...draft, pages: live(draft.pages), entries: live(draft.entries) };
}

/** What a preview can show: the draft, the draft as visitors will see it after a publish, or the published version. */
export const PREVIEWS = ['draft', 'visitor', 'live'] as const;
export type Preview = (typeof PREVIEWS)[number];
/** The site as a preview shows it; null: the published version is asked for, and there is none yet. */
export const previewData = (site: Site, as: Preview = 'draft'): SiteData | null => (as === 'live' ? loadPublished(site) : as === 'visitor' ? visitorDraft(site) : site.loadDraft());

export interface PendingRecord {
  kind: 'settings' | 'tokens' | 'page' | 'section' | 'entry' | 'component' | 'menu' | 'form' | 'type' | 'media' | 'redirect' | 'font' | 'script';
  /** Id of the record; path of a media file, address of a redirect, name of a menu or component; "site" for settings and tokens. */
  id: string;
  /** Title of a page or entry, name of an item type or a font; for a section the title of the page or entry that shows it. */
  title?: string;
  locale?: string;
  /** Item type of an entry. */
  type?: string;
  /** For a section: what shows it, like "page:home" or "entry:first-article"; of several the one that had it first. */
  on?: string;
  /** Where a redirect leads; not for an address that is gone for good. */
  to?: string;
  /** Saved after the review that was sent (checkReview). */
  sinceReview?: true;
}
export interface Pending {
  live: number | null; added: PendingRecord[]; changed: PendingRecord[]; removed: PendingRecord[];
  /** Stands for exactly this list and the content behind it: "<last revision>-<hash>". */
  review: string;
}

/** The records of a view one by one: files and redirects, which a manifest keeps as one list each, get a key of their own. */
function singleRecords(d: SiteData): Map<string, unknown> {
  const m = recordsOf(d);
  m.delete('redirects');
  m.delete('media');
  for (const r of d.redirects) if (!isBack(r)) m.set('redirect:' + r.from, r);
  for (const f of d.media.values()) m.set('media:' + f.path, f);
  return m;
}

/** `site`: knows on which page a section was made. */
function describeRecord(site: Site, key: string, value: unknown, d: SiteData): PendingRecord {
  const i = key.indexOf(':');
  if (i < 0) return { kind: key as PendingRecord['kind'], id: 'site' };
  const kind = key.slice(0, i) as PendingRecord['kind'], id = key.slice(i + 1);
  switch (kind) {
    case 'page': { const p = value as Page; return { kind, id, title: p.title, locale: p.locale }; }
    case 'entry': { const e = value as Entry; return { kind, id, title: e.title, locale: e.locale, type: e.type }; }
    case 'section': {
      const list = listingIt(d, id).filter((x) => x.status === 'published'), on = list.length > 1 ? firstWith(site, id, list)!.on : list[0];
      return { kind, id, ...(on ? { title: on.title, locale: on.locale, on: keyOf(on) } : {}) };
    }
    case 'type': case 'font': return { kind, id, title: (value as ItemType | SiteFont).name };
    case 'menu': { const [name, locale] = id.split(':'); return { kind, id: name!, locale }; }
    case 'redirect': { const { to } = value as Redirect; return { kind, id, ...(to ? { to } : {}) }; }
    default: return { kind, id };
  }
}

/**
 * Content to compare: a page or entry that was saved again with nothing changed is the same, and an item type at another place in the lists. Who gets
 * the email about requests acts at once (notifications.set), so it never waits for a publish.
 */
function contentOf(key: string, value: unknown): string {
  if (key === 'settings') return bodyOf({ ...(value as SiteData['settings']), notifications: undefined });
  if (key.startsWith('type:')) return bodyOf({ ...(value as ItemType), order: undefined });
  if (!/^(page|entry):/.test(key)) return bodyOf(value);
  return bodyOf({ ...(value as Page | Entry), updatedAt: undefined, textAt: undefined });
}

/** The last list of each site, which holds until something is written: the admin asks for it every minute, and a publish looks at it once more. */
const lists = new WeakMap<Site, { of: string; list: Pending }>();
/** What publishing now would add to, change on and remove from the live site. Reads only. */
export function pending(site: Site): Pending {
  const of = site.db.version(), had = lists.get(site);
  if (had?.of === of) return had.list;
  // Read before the draft: what another process saves while this one reads counts as saved after the review.
  const last = lastRevision(site.db);
  const liveId = publishedId(site);
  const live = loadPublished(site);
  const draft = nextVersion(site, live);
  const now = singleRecords(draft);
  const was = live ? singleRecords(live) : new Map<string, unknown>();
  const out: Pending = { live: liveId, added: [], changed: [], removed: [], review: '' };
  const parts: [string, string | null][] = [];
  for (const [key, value] of now) {
    if (sameJson(value, was.get(key))) continue; // nearly all of them
    const content = contentOf(key, value);
    if (was.has(key) && content === contentOf(key, was.get(key))) continue;
    out[was.has(key) ? 'changed' : 'added'].push(describeRecord(site, key, value, draft));
    parts.push([key, content]);
  }
  for (const [key, value] of was) {
    if (now.has(key)) continue;
    out.removed.push(describeRecord(site, key, value, live!));
    parts.push([key, null]);
  }
  parts.sort(([a], [b]) => (a < b ? -1 : 1));
  out.review = `${last}-${sha256Hex(JSON.stringify([out.live, parts])).slice(0, 16)}`;
  lists.set(site, { of, list: out });
  return out;
}

/**
 * Refuses when a publish would now change something else than the list that `review` stands for. The error holds the fresh
 * list, with what was saved since then marked.
 */
export function checkReview(site: Site, review: string): Pending {
  const now = pending(site);
  if (now.review.split('-')[1] === review.split('-')[1]) return now;
  return refuse(now, savedSince(site, review));
}

/** A review that publish.pending checked in a batch, and the steps of the commands of that batch: their changes belong to its publish. */
export interface Reviewed { seen: Pending; steps: string[] }

/** Refuses when somebody else than the batch saved a record after the review that is on the list then or now, or changed what is live. */
function checkReviewed(site: Site, { seen, steps }: Reviewed): void {
  const now = pending(site);
  const saved = savedSince(site, seen.review, steps);
  const listed = [seen, now].flatMap((p) => [...p.added, ...p.changed, ...p.removed]);
  if (now.live !== seen.live || listed.some((r) => saved.has(recordKey(r)))) refuse(now, saved);
}

/** The key of a record in the revisions. */
const recordKey = (r: PendingRecord) => `${r.kind}:${r.id}${r.kind === 'menu' ? `:${r.locale}` : ''}`;

/** Keys of the records that were saved after a review, without what the steps `own` saved. */
const savedSince = (site: Site, review: string, own: string[] = []): Set<string> =>
  new Set(site.db.all<{ entity: string; entity_id: string; step: string | null }>(`SELECT DISTINCT entity, entity_id, step FROM ${REVISIONS} WHERE id>?`, Number(review.split('-')[0]))
    .filter((r) => r.step === null || !own.includes(r.step)).map((r) => `${r.entity}:${r.entity_id}`));

function refuse(now: Pending, saved: Set<string>): never {
  const mark = (list: PendingRecord[]) => list.map((r): PendingRecord => (saved.has(recordKey(r)) ? { ...r, sinceReview: true } : r));
  const fresh: Pending = { ...now, added: mark(now.added), changed: mark(now.changed), removed: mark(now.removed) };
  return fail('draft_changed', 'The draft or the live site changed after this review. Nothing was published.', 'Look at the fresh list in data (sinceReview marks what was saved meanwhile), show it to whoever decides, and send its review.', 'review', fresh);
}

/**
 * What a caller goes by: the newest revision that it has read, the records that count for it (changedSince), and the version that was live then.
 * `undoes`: the revisions that it is about to take back, `patches`: what it is about to change in the settings, `goes`: the records that it is about
 * to delete or hide, `uses`: what it knows to lose something with them.
 */
export interface Seen { revision: number; records: string[]; live?: number | null; undoes?: number[]; patches?: Record<string, unknown>[]; goes?: string[]; uses?: UsedBy[] }
/**
 * Refuses when one of these records is no longer what the caller (`by`) has seen, another version is live, something else uses by now what goes
 * away, or one of the undos cannot be done.
 */
export function checkSeen(site: Site, by: Actor, seen: Seen): void {
  const newer = changedSince(site, seen.revision, seen.records), live = publishedId(site);
  if (!newer.length && (seen.live === undefined || seen.live === live)) return checkUsed(site, by, seen);
  fail('changed_since', `Nothing was done: ${newer.length ? `there is something newer than revision ${seen.revision}: ${inWords(newer)}` : `version ${live} is live now, not ${seen.live ?? 'none'}`}.`,
    'Read what is there now (revisions.list, publish.pending), decide again, and send the newest revision of that answer.', 'ifUnchanged', { newer: inData(newer), live });
}

function checkUsed(site: Site, by: Actor, { undoes = [], patches = [], goes = [], uses: known = [] }: Seen): void {
  checkUndo(site, by, undoes, patches);
  const uses = usesLost(site, by, undoes, patches, goes), agreed = new Set(known.map(useKey));
  if (uses.every((x) => agreed.has(useKey(x)))) return;
  fail('used_elsewhere', `Nothing was done, because more would change with it: ${uses.slice(0, 20).map(useText).join(', ')}${uses.length > 20 ? ', …' : ''}.`,
    'Ask whoever decides. To go ahead, send the batch again with uses of data as ifUnchanged.uses.', undoes.length || patches.length ? 'ifUnchanged.undoes' : 'ifUnchanged.goes', { uses });
}

/** What has to hold for a publish. */
export interface PublishGuard {
  /** The review of the list that somebody saw (checkReview). */
  review?: string;
  /** The review that the batch around this publish checked before it saved its own changes. */
  reviewed?: Reviewed;
  /** Gets exactly the draft that goes live, and throws when it may not. */
  check?: (draft: SiteData) => void;
}

/**
 * Publish the draft: add automatic 301s for moved routes (into the draft too, so they survive), store the snapshot and
 * point `published` at it. Runs in one transaction together with the checks of `guard`: the write lock of the platform holds
 * back only its own process, and the CLI writes to the same database from another one.
 */
export function publish(site: Site, by: string, message: string, guard: PublishGuard = {}): { snapshot: number; redirectsAdded: Redirect[] } {
  return site.db.transaction(() => {
    if (guard.review) checkReview(site, guard.review);
    if (guard.reviewed) checkReviewed(site, guard.reviewed);
    const prev = loadPublished(site);
    let draft = site.loadDraft();
    const added = movedRedirects(prev, draft);
    guard.check?.(withMoved(draft, added));
    if (added.length) {
      // Nobody's step: an undo after a publish takes back the last edit, not these.
      site.marked(newStep(), () => { for (const r of added) site.putRedirect(by, r); });
      draft = { ...draft, redirects: site.redirects() };
    }
    const manifest = storeManifest(site, draft);
    site.db.run('INSERT INTO snapshots(created_at, actor, message, manifest, revision) VALUES(?,?,?,?,?)', site.iso(), by, message, JSON.stringify(manifest), lastRevision(site.db));
    const id = Number(site.db.get<{ id: number }>('SELECT last_insert_rowid() AS id')!.id);
    setLive(site, id);
    return { snapshot: id, redirectsAdded: added };
  });
}

/**
 * What became of the scripts, where the snapshot has others than now. An admin takes over those of the snapshot (`scriptsBack`: new or
 * changed by it). For everybody else they stay as they are (`scriptsKept`): a script that an admin took off the site must not come back
 * because somebody rolls back a price.
 */
export interface ScriptsAnswer { scriptsBack?: string[]; scriptsRemoved?: string[]; scriptsKept?: string[] }
function scriptsAnswer(actor: Actor, now: SiteData['scripts'], then: SiteData['scripts']): ScriptsAnswer {
  const same = (id: string) => { const [a, b] = [now.get(id), then.get(id)]; return !!a && !!b && scriptHash(a) === scriptHash(b) && stableJson(a) === stableJson(b); };
  const back = [...then.keys()].filter((id) => !same(id)), removed = [...now.keys()].filter((id) => !then.has(id));
  if (!hasScope(actor.scopes, 'admin')) return back.length || removed.length ? { scriptsKept: [...new Set([...back, ...removed])].sort() } : {};
  return { ...(back.length ? { scriptsBack: back } : {}), ...(removed.length ? { scriptsRemoved: removed } : {}) };
}

/** Point the live site at an older (or newer) snapshot. The draft is not touched. The scripts change with it for an admin only (ScriptsAnswer). */
export function rollback(site: Site, actor: Actor, id: number): ScriptsAnswer {
  return site.db.transaction(() => {
    const { m } = manifestOf(site, id);
    const live = loadPublished(site);
    const answer = scriptsAnswer(actor, live?.scripts ?? new Map(), scriptsIn(site, m));
    setLive(site, id, answer.scriptsKept ? live!.scriptsFrom ?? live!.snapshotId! : id);
    return answer;
  });
}

/** When a snapshot was made, and the last revision that is in it. Older releases did not keep that one, so the time has to do. */
export function madeAt(site: Site, id: number): { at: string; revision: number } {
  const r = site.db.get<{ at: string; revision: number }>(`SELECT created_at AS at, COALESCE(revision, (SELECT MAX(id) FROM ${REVISIONS} WHERE at<=s.created_at), 0) AS revision FROM snapshots s WHERE id=?`, id);
  return r ?? fail('snapshot_not_found', `Snapshot ${id} does not exist.`, 'List snapshots with history.list.', 'snapshot');
}

/** Newest first. `before`: only those with a smaller number. `total` counts all; `next` is the `before` of the page after this one, null at the end. */
export function snapshots(site: Site, limit: number, before = Number.MAX_SAFE_INTEGER): { snapshots: SnapshotInfo[]; total: number; limit: number; next: number | null } {
  const live = publishedId(site);
  const rows = site.db.all<{ id: number; created_at: string; actor: string; message: string; manifest: string }>('SELECT id, created_at, actor, message, manifest FROM snapshots WHERE id<? ORDER BY id DESC LIMIT ?', before, limit + 1);
  const page = rows.slice(0, limit)
    .map((r) => ({ id: r.id, createdAt: r.created_at, actor: r.actor, message: r.message, records: Object.keys(JSON.parse(r.manifest)).length, published: r.id === live }));
  return { snapshots: page, total: site.db.get<{ n: number }>('SELECT COUNT(*) AS n FROM snapshots')!.n, limit, next: rows.length > limit ? page.at(-1)!.id : null };
}

/**
 * A record that a restore kept or removed. `slug`, `path`: a kept draft that had to give its address to a page or entry of the snapshot, `path`
 * when it was one of its own. `parent`: a kept draft that is a top-level page or category now, because its parent is gone or is below it in the snapshot.
 */
export interface RestoredRecord extends PendingRecord { slug?: { was: string; now: string }; path?: { was: string; now: string | null }; parent?: { was: string; title?: string } }
/** `locales`: languages that stay on for the kept drafts written in them, although the snapshot does not have them. */
export interface Restored extends ScriptsAnswer { kept: RestoredRecord[]; removed: RestoredRecord[]; locales?: string[] }

/**
 * The entries of `now` that a restore would take away from the entries that need them: the targets of their ref fields, and the
 * targets of those. A kept draft needs the target in its own language too, an entry of the snapshot only what the snapshot lacks.
 */
function referred(back: Entry[], drafts: Entry[], now: Entry[], types: Map<string, ItemType>): Entry[] {
  const found: Entry[] = [];
  const all = [...back, ...drafts];
  for (const e of all) { // grows while it runs
    for (const f of types.get(e.type)?.fields ?? []) {
      for (const group of f.type === 'ref' ? refGroups(e.fields[f.name]) : []) {
        const versions = (list: Entry[]) => list.filter((x) => x.type === f.to && x.group === group);
        const own = back.includes(e) ? [] : versions(now).filter((x) => x.locale === e.locale);
        for (const x of own.length ? own : versions(all).length ? [] : versions(now)) {
          if (all.some((y) => y.id === x.id) || versions(all).some((y) => y.locale === x.locale)) continue;
          found.push(x);
          all.push(x);
        }
      }
    }
  }
  return found;
}

/**
 * Replace the draft with the content of a snapshot. Pages and entries that have status draft now stay, with what they show and
 * the languages they are written in: a snapshot never holds drafts, so it can neither say that they are gone nor bring their
 * text back. Entries that a ref field needs stay as well when the snapshot does not have them, like the category of a draft
 * article. Media files, fonts, sections and the notification settings stay too, the scripts unless an admin restores (ScriptsAnswer), and
 * the automatic redirects to what the snapshot has: somebody may know an address from since. When it has other languages, what stays goes along.
 */
export function restoreDraft(site: Site, by: Actor, id: number): Restored {
  const snapshot = loadSnapshot(site, id);
  return site.db.transaction(() => {
    const there = site.loadDraft(), now = withLanguagesOf(site, snapshot.settings).is;
    const draftsOf = <T extends Page | Entry>(list: T[]) => list.filter((x) => x.status === 'draft');
    const pages = draftsOf(now.pages), entries = draftsOf(now.entries);
    // What comes back: the snapshot without the pages and entries that are drafts now, and without the sections that only those show.
    const without = <T extends Page | Entry>(list: T[], kept: T[]) => list.filter((x) => !kept.some((y) => y.id === x.id));
    const back = { pages: without(snapshot.pages, pages), entries: without(snapshot.entries, entries) };
    entries.push(...referred(back.entries, entries, now.entries, new Map([...now.types, ...snapshot.types])));
    const shown = new Set([...back.pages, ...back.entries].flatMap((x) => x.sections));
    const d: SiteData = { ...snapshot, ...back, sections: new Map([...snapshot.sections].filter(([s]) => shown.has(s))) };

    // Item types, components and forms that only the kept drafts use.
    const extra = new Map<string, Target>();
    const keep = (entity: 'type' | 'component' | 'form', name: string | undefined) => {
      const [mine, theirs] = entity === 'type' ? [now.types, d.types] : entity === 'component' ? [now.components, d.components] : [now.forms, d.forms];
      const value = name === undefined || theirs.has(name) ? undefined : mine.get(name);
      if (!value || extra.has(`${entity}:${name}`)) return;
      extra.set(`${entity}:${name}`, { entity, id: name!, value });
      if (entity === 'component') shows((value as ComponentRec).html);
      if (entity !== 'type') return;
      const t = value as ItemType;
      for (const c of [t.card, t.template]) keep('component', c);
      for (const f of t.fields) keep('type', f.to);
    };
    const shows = (html: string) => {
      for (const [, tag, name] of html.matchAll(/<kz-(component|form)\b[^>]*?\sname="([^"]+)"/g)) keep(tag as 'component' | 'form', name);
      for (const [, type] of html.matchAll(/<kz-slot\b[^>]*?\sof="([^"]+)"/g)) keep('type', type);
      for (const [, card] of html.matchAll(/<kz-slot\b[^>]*?\scard="([^"]+)"/g)) keep('component', card);
    };
    // And the ones that ref fields of the snapshot point to, when it was published without them.
    for (const t of d.types.values()) for (const f of t.fields) keep('type', f.to);
    for (const x of [...pages, ...entries]) for (const s of x.sections) shows(now.sections.get(s) ?? '');
    for (const e of entries) {
      keep('type', e.type);
      for (const v of Object.values(e.fields)) if (typeof v === 'string') shows(v);
    }

    // A section that a restored page shows too gets the text of the snapshot; the draft keeps its own text in a copy.
    const draftName = (name: string, taken: (name: string) => boolean) => freeName(name, taken, { suffix: '-draft' });
    const copies = new Map<string, string>(), copyOf = new Map<string, string>();
    for (const s of new Set([...pages, ...entries].flatMap((x) => x.sections))) {
      const html = now.sections.get(s);
      if (html === undefined || !d.sections.has(s) || d.sections.get(s) === html) continue;
      const copy = draftName(s, (x) => [now.sections, d.sections, copies].some((m) => m.has(x)));
      copyOf.set(s, copy);
      copies.set(copy, sectionCopy(html, copy));
    }
    const withCopies = <T extends Page | Entry>(x: T): T => ({ ...x, sections: x.sections.map((s) => copyOf.get(s) ?? s) });

    // The snapshot has the first right to a slug.
    const slugs = new Map<string, { was: string; now: string }>();
    const place = <T extends Page | Entry>(kind: 'page' | 'entry', list: T[], theirs: T[], at: (x: T) => string): T[] => {
      const taken = new Set(theirs.map(at));
      const wanted = new Set(list.map(at));
      return list.map((x) => {
        const used = (slug: string) => [taken, wanted].some((s) => s.has(at({ ...x, slug })));
        const y = taken.has(at(x)) ? { ...x, slug: draftName(x.slug || 'home', used) } : x;
        if (y !== x) slugs.set(`${kind}:${x.id}`, { was: x.slug, now: y.slug });
        taken.add(at(y));
        return y;
      });
    };
    // And the first right to its hierarchy: where the parents of both together lead in a circle, a kept draft moves to the top. Only
    // a snapshot that has a circle of its own gives up a parent itself.
    const parents = new Map([...d.pages, ...pages].map((p) => [p.id, p.parent]));
    for (const p of pages) if (p.parent && !parents.has(p.parent)) parents.set(p.id, undefined);
    for (const p of [...pages, ...d.pages]) if (inLoop(p.id, (x) => parents.get(x))) parents.set(p.id, undefined);
    const moved = (p: Page) => parents.get(p.id) !== p.parent;
    const toTop = (p: Page): Page => { const { parent: _parent, ...rest } = p; return moved(p) ? rest : p; };
    const pageAt = (p: Page) => `${p.locale}|${p.parent ?? ''}|${p.slug}`;
    const still = d.pages.filter((p) => !moved(p));
    const entryAt = (e: Entry) => `${e.type}|${e.locale}|${e.slug}`;
    const backPages = [...still, ...place('page', d.pages.filter(moved).map(toTop), still, pageAt)];
    let keptPages = place('page', pages.map((p) => toTop(withCopies(p))), backPages, pageAt);
    const types = new Map([...d.types, ...[...extra.values()].flatMap((t): [string, ItemType][] => (t.entity === 'type' ? [[t.id, t.value as ItemType]] : []))]);
    // The same for categories below others.
    const linked = uncircled({ types, entries: [...entries.map(withCopies), ...d.entries] });
    const backEntries = linked.slice(entries.length);
    let keptEntries = place('entry', linked.slice(0, entries.length), backEntries, entryAt);

    // Notification settings work at once, without a publish, and setting them needs admin (notifications.set): those of now stay.
    // A language that is off gives its pages no address, so those of the kept drafts stay on.
    const locales = [...new Set([...pages, ...entries].map((x) => x.locale))].filter((L) => there.settings.locales.includes(L) && !d.settings.locales.includes(L));
    const settings = { ...d.settings, locales: [...d.settings.locales, ...locales], notifications: there.settings.notifications };

    // And the first right to an address. Different slugs can lead to the same one: "/blog/spring" is an article, or a page below
    // /blog. Each kept draft in turn gets an address that nothing before it has, a page before its subpages, which move with it.
    const routes = () => routesOf({ settings, types, pages: [...backPages, ...keptPages], entries: [...backEntries, ...keptEntries] }, { drafts: true });
    const routeKey = (r: Pick<Route, 'kind' | 'id'>) => `${r.kind}:${r.id}`;
    const settled = new Set([...backPages.map((p) => `page:${p.id}`), ...backEntries.map((e) => `entry:${e.id}`)]);
    const withSlug = <T extends Page | Entry>(list: T[], id: string, slug: string) => list.map((x) => (x.id === id ? { ...x, slug } : x));
    const lostPaths = new Map<string, string>();
    let at = routes();
    const pathOf = (key: string) => at.find((x) => routeKey(x) === key)?.path;
    for (const r of at.filter((x) => !settled.has(routeKey(x))).sort((a, b) => Number(a.kind === 'entry') - Number(b.kind === 'entry') || a.path.length - b.path.length)) {
      const taken = new Set(at.filter((x) => settled.has(routeKey(x))).map((x) => x.path));
      const hidden = () => { const path = pathOf(routeKey(r)); return path !== undefined && taken.has(path); };
      settled.add(routeKey(r));
      if (!hidden()) continue;
      const page = r.kind === 'page' ? keptPages.find((p) => p.id === r.id) : undefined;
      let entry = r.kind === 'entry' ? keptEntries.find((e) => e.id === r.id) : undefined;
      // One of its own gives way to the one of the type.
      if (entry?.path) {
        lostPaths.set(routeKey(r), entry.path);
        const { path: _, ...rest } = entry;
        entry = rest;
        keptEntries = keptEntries.map((e) => (e.id === r.id ? rest : e));
        at = routes();
        if (!hidden()) continue;
      }
      // Where the address is made of the id alone, another slug does not change it.
      if (entry && !types.get(entry.type)!.url!.includes('{slug}')) continue;
      const was = slugs.get(routeKey(r))?.was ?? (page ?? entry)!.slug;
      const used = new Set(page ? [...backPages, ...keptPages].map(pageAt) : [...backEntries, ...keptEntries].map(entryAt));
      const next = draftName(was || 'home', (slug) => {
        if (used.has(page ? pageAt({ ...page, slug }) : entryAt({ ...entry!, slug }))) return true;
        if (page) keptPages = withSlug(keptPages, r.id, slug); else keptEntries = withSlug(keptEntries, r.id, slug);
        at = routes();
        return hidden();
      });
      slugs.set(routeKey(r), { was, now: next });
    }

    const [before, after] = [now, { ...d, settings, types, pages: [...backPages, ...keptPages], entries: [...backEntries, ...keptEntries] }].map((x) => buildUrlTable(x, { drafts: true })) as [UrlTable, UrlTable];
    const known = new Set(d.redirects.map((r) => r.from)), since = now.redirects.flatMap((r) => { const to = r.auto && !known.has(r.from) ? pathIn(before, after, readablePath(r.to)) : undefined; return to === undefined ? [] : [{ ...r, to }]; });

    const of = (entity: string, list: Iterable<[string, unknown]>): Target[] => [...list].map(([key, value]) => ({ entity, id: key, value }));
    const byId = <T extends { id: string }>(list: T[]) => list.map((x): [string, T] => [x.id, x]);
    const scripts = scriptsAnswer(by, now.scripts, snapshot.scripts);
    const removable = (v: SiteData, p: Page[], e: Entry[]) => [
      ...(scripts.scriptsKept ? [] : of('script', v.scripts)),
      ...of('page', byId(p)), ...of('entry', byId(e)), ...of('component', v.components), ...of('menu', v.menus), ...of('form', v.forms), ...of('type', v.types),
      ...of('redirect', v.redirects.map((r): [string, Redirect] => [r.from, r])),
    ];
    const lasting = (v: SiteData): Target[] => [{ entity: 'settings', id: 'site', value: v.settings }, { entity: 'tokens', id: 'site', value: v.tokens }, ...of('section', v.sections), ...of('media', v.media), ...of('font', v.fonts)];
    const keyOf = (t: Target) => `${t.entity}:${t.id}`;
    const wanted = [...removable({ ...d, redirects: [...d.redirects, ...since] }, [...backPages, ...keptPages], [...backEntries, ...keptEntries]), ...extra.values()];
    const names = new Set(wanted.map(keyOf));
    const have = removable(there, there.pages, there.entries), own = new Set([...keptPages, ...keptEntries].flatMap((x) => x.sections.filter((s) => !d.sections.has(s) && !copies.has(s))));
    const gone = have.filter((t) => !names.has(keyOf(t)));
    const current = new Map([...have, ...lasting(there)].map((t) => [keyOf(t), t.value]));
    // Not checked: the drafts have made room above, and a snapshot in which two share an address must still come back. validate names them.
    site.asOne(() => settle(site, by, [...gone.map((t) => ({ ...t, value: undefined })), ...different([...wanted, ...of('section', copies), ...of('section', [...now.sections].filter(([s]) => own.has(s))), ...lasting({ ...d, settings })], (t) => current.get(keyOf(t)))]), { check: false });
    noteRestore(site, id);
    const titles = new Map([...now.pages, ...d.pages].map((p) => [p.id, p.title]));
    const topped = new Map<string, RestoredRecord['parent']>(pages.filter(moved).map((p) => [`page:${p.id}`, { was: p.parent!, title: titles.get(p.parent!) }]));
    entries.forEach((e, i) => { const [up] = e.fields.parent === linked[i]!.fields.parent ? [] : refTargets(now.entries, e.type, e.fields.parent, e.locale); if (up) topped.set(`entry:${e.id}`, { was: up.id, title: up.title }); });
    const describe = (t: Target): RestoredRecord => ({
      ...describeRecord(site, keyOf(t), t.value, now),
      ...(slugs.has(keyOf(t)) ? { slug: slugs.get(keyOf(t))! } : {}),
      ...(lostPaths.has(keyOf(t)) ? { path: { was: lostPaths.get(keyOf(t))!, now: pathOf(keyOf(t)) ?? null } } : {}),
      ...(topped.has(keyOf(t)) ? { parent: topped.get(keyOf(t)) } : {}),
    });
    return {
      kept: [...of('page', byId(keptPages)), ...of('entry', byId(keptEntries)), ...of('section', copies), ...extra.values()].map(describe), removed: gone.map(describe),
      ...(locales.length ? { locales } : {}), ...scripts,
    };
  });
}
