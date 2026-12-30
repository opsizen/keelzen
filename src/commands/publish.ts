// Validate, preview, publish, rollback, history. Drafts are the default; nothing goes live until publish.
import { z } from 'zod';
import { comingNames, siteDomains } from './content.js';
import { ENTRY_CHANGE, changedEntry } from './items.js';
import { define, o, type RunCtx } from './registry.js';
import { bodyOf, changeOf, decode, isUndone, languageBack, laterThan, nowOf, revertRevisions, revision, sameStep, scopeFor, undo, usesLost, type Reverted, type RevisionRow } from '../core/undo.js';
import { hasOriginal } from '../core/originals.js';
import { lastRevision, REVISIONS } from '../core/db-schema.js';
import { fail } from '../core/errors.js';
import { inPages } from './in-pages.js';
import { hasScope } from '../core/instance.js';
import { scriptBytes, scriptHash, type SiteScript } from '../core/scripts.js';
import { formRecipientRemarks, leadEmailRemarks, remarks, type Remark } from '../core/form-data.js';
import { PREVIEWS, checkReview, loadPublished, madeAt, nextVersion, pending, previewData, publish, publishedId, restoreDraft, rollback, snapshots } from '../core/publish.js';
import { hiddenRemarks } from '../core/languages.js';
import { SettingsSchema, idStr } from '../core/schema.js';
import { withTextMoment } from '../core/words.js';
import { validate, validateBeside, type Issue, type ValidateOpts, type ValidateReport } from '../render/validate.js';
import { renderPath } from '../render/page.js';
import { canonicalOrigin, withoutRemoved } from '../core/origin.js';
import { products } from '../core/shop.js';
import type { Site, SiteData, Step } from '../core/site.js';
import { keyOf, useText } from '../core/used-on.js';

/** Canonical origin of a site: settings.primaryDomain, else the first mapped domain (https), else the request origin, else localhost. */
export function siteOrigin(ctx: RunCtx): string {
  return canonicalOrigin(ctx.platform, ctx.site.slug, ctx.site.settings()) ?? ctx.origin ?? ctx.platform.localOrigin;
}

const checkOpts = (ctx: RunCtx): ValidateOpts => ({ origin: siteOrigin(ctx), now: ctx.platform.now(), canTransform: ctx.platform.ports.images.canTransform, names: comingNames(ctx), domains: siteDomains(ctx), shop: ctx.platform.shop.view(ctx.site, undefined, true) });
/** The draft as it counts: a main address that was taken off the site is none any more, so there is nothing to say of it. */
const asItCounts = ({ platform, site }: RunCtx, draft: SiteData): SiteData => ({ ...draft, settings: withoutRemoved(platform, site.slug, draft.settings) });
interface Check { of: string; at: number; report?: ValidateReport; done?: Promise<ValidateReport | undefined> }
/** The last check of each site. On a large one it takes seconds, and the admin asks for it after each save and every minute, and then publishes. */
const checks = new WeakMap<Site, Check>(), HOUR = 3_600_000;
/** What a report holds for: the draft, the live version, because the redirects of moved pages count, and the names and the products of the site, which are no part of the draft. */
const stateOf = (ctx: RunCtx, revision = lastRevision(ctx.site.db), live = publishedId(ctx.site)) => `${revision}|${live}|${comingNames(ctx)}|${products(ctx.site).map((p) => p.id)}`;
const lastCheck = (ctx: RunCtx) => { const last = checks.get(ctx.site); return last?.of === stateOf(ctx) ? last : undefined; };
/**
 * Checks the draft as it is now, unless that was done within the hour: an announcement can end. One runs at a time: whoever waits for one that a save has
 * overtaken gets the next.
 */
async function checked(ctx: RunCtx): Promise<ValidateReport> {
  const { site } = ctx;
  for (;;) {
    const at = ctx.platform.now().getTime();
    let check = lastCheck(ctx);
    if (!check || at - check.at > HOUR) {
      // First the state: what another process saves while the draft is read may be missing in it.
      const revision = lastRevision(site.db), mine: Check = (check = { of: stateOf(ctx, revision), at }), draft = asItCounts(ctx, nextVersion(site)), isLast = () => checks.get(site) === mine;
      checks.set(site, mine);
      // Whoever saves something meanwhile reads what that left, and then asks for the check of it, which ends this one: it keeps out of their way for a second.
      let inTheWay = true;
      const overtaken = () => { try { return lastRevision(site.db) !== revision; } catch { return false; /* the website was closed */ } };
      const going = async () => {
        if (inTheWay && overtaken()) { inTheWay = false; for (let i = 0; i < 20 && isLast(); i++) await new Promise((go) => setTimeout(go, 50)); }
        return isLast();
      };
      mine.done = validateBeside(draft, checkOpts(ctx), going).then((r) => (mine.report = r)).finally(() => { if (!mine.report && isLast()) checks.delete(site); });
    }
    const report = check.report ?? (await check.done);
    if (report) return report;
  }
}
/** The check for a publish, not in its transaction, in which everybody else waits. One with a review that is out of date does not come to it. */
async function checkedFor(ctx: RunCtx, { review }: { review?: string }): Promise<void> {
  if (review) checkReview(ctx.site, review);
  await checked(ctx);
}

define({
  name: 'validate', title: 'Validate the draft', scope: 'read',
  description: 'Checks what would go live: section roots, unsafe HTML, missing sections/components/forms/icons/media, pages and entries with the same address (duplicate_path), broken internal links, menus, headings, alt text, SEO basics, translations, contrast, and sample text or empty pages that are still there (sample_text). Errors block publish. Run before reporting work as done. Many findings come in pages, errors first: found counts all of them by their code.',
  input: o({ page: z.number().int().min(1).optional().describe('A page of the findings. Without it an assistant gets the first one, and a program all at once.') }),
  async run(ctx, { page = ctx.actor.via === 'mcp' ? 1 : undefined }) {
    const report = await checked(ctx), { errors, warnings } = report, pages = page === undefined ? [] : inPages({ errors, warnings });
    if (page === undefined || pages.length < 2) return report;
    const byCode = (all: Issue[]) => { const n: Record<string, number> = {}; for (const x of all) n[x.code] = (n[x.code] ?? 0) + 1; return n; };
    return { ok: report.ok, found: { errors: byCode(errors), warnings: byCode(warnings) }, checked: report.checked, page, pages: pages.length, ...(page < pages.length ? { next: { cmd: 'validate', input: { page: page + 1 } } } : {}), errors: [], warnings: [], ...pages[page - 1] };
  },
});

define({
  name: 'preview.render', title: 'Render a page of the draft or the live site', scope: 'read',
  description: 'Renders a path from the DRAFT, with the pages and entries that have status draft; as:"visitor" (or asVisitor:true) leaves these out and shows what visitors get after a publish, and as:"live" shows the published version, to compare with (not_published before the first publish). Returns status, warnings and the HTML of <main> (full:true for the whole document); location: where it leads, or for a page that is shown at another address too, its own. Use to check work before publishing; the live site is unchanged.',
  input: o({ path: z.string().startsWith('/').default('/'), full: z.boolean().default(false), as: z.enum(PREVIEWS).optional().describe('Default: draft'), asVisitor: z.boolean().default(false).describe('The same as as:"visitor"'),
    uncut: z.boolean().default(false).describe('For programs that show the page. Without it, HTML of more than 60,000 characters ends there with <!-- truncated -->'),
    entry: o({ id: idStr, ...ENTRY_CHANGE }).optional().describe('An entry with changes as for entries.update, to see its page before they are saved. Nothing is stored') }),
  example: { path: '/services' },
  run(ctx, input) {
    const shown = previewData(ctx.site, input.as ?? (input.asVisitor ? 'visitor' : 'draft'))
      ?? fail('not_published', 'This website is not published yet, so there is no live version to show.', 'Leave out as:"live" to see the draft. The first publish makes it live.', 'as');
    if (input.entry) {
      if (input.as === 'live') fail('invalid_input', 'The live site has no changes that are not saved.', 'Leave out as:"live", or entry.', 'entry');
      const now = ctx.site.entry(input.entry.id) ?? fail('entry_not_found', `No entry "${input.entry.id}".`, 'List entries with entries.list.', 'entry.id');
      const next = withTextMoment(changedEntry(ctx, now, input.entry), now, shown.types.get(now.type), shown.settings.timezone);
      shown.entries = shown.entries.map((e) => (e.id === next.id ? next : e));
    }
    const res = renderPath(shown, input.path, { origin: siteOrigin(ctx), canTransform: ctx.platform.ports.images.canTransform, now: ctx.platform.now(), preview: true, shop: ctx.platform.shop.view(ctx.site, undefined, true) });
    if (res.type === 'redirect') return { status: res.status, location: res.location };
    if (res.type === 'file') return { status: res.status, contentType: res.contentType, body: res.body };
    const html = input.full ? res.html : (/<main id="main">([\s\S]*)<\/main>/.exec(res.html)?.[1] ?? '');
    return { status: res.status, ...(res.own === undefined ? {} : { location: res.own }), warnings: res.warnings, bytes: res.html.length, html: html.length > 60_000 && !input.uncut ? html.slice(0, 60_000) + '\n<!-- truncated -->' : html };
  },
});

const reviewStr = z.string().regex(/^\d+-[0-9a-f]{16}$/, 'Send the review of a publish.pending answer');

define({
  name: 'publish.pending', title: 'List what a publish would change', scope: 'read',
  description: 'Compares the draft with the live site: the records that publishing now would add, change or remove (kind, id, title, locale; type for entries, to for redirects), with the automatic redirects of moved pages. A publish always takes the whole draft live, so show this to the site owner first. Pages and entries with status draft are left out. review stands for exactly this list: send it with publish, so that nothing goes live that was saved later. Called with the review of an earlier answer, it is refused (draft_changed) when that answer is out of date. Changes nothing.',
  input: o({ review: reviewStr.optional() }),
  run(ctx, input) {
    if (!input.review) return pending(ctx.site);
    const seen = checkReview(ctx.site, input.review);
    if (ctx.batch) ctx.batch.seen = seen;
    return seen;
  },
});

define({
  name: 'publish', title: 'Publish the draft', scope: 'publish', write: true, openWorld: true,
  description: 'Validates, then stores an immutable snapshot and makes it live. Paths that changed get automatic 301s. Validation errors block publishing (force:true needs admin). With the review of publish.pending it is refused (draft_changed) when anything was saved after that list was made; the error holds the fresh list. To save something yourself in between, send a batch: publish.pending with the review, your changes, publish; it is refused the same way when somebody else saved anything meanwhile. Only publish when the site owner asked for it.',
  input: o({ message: z.string().max(300).default(''), force: z.boolean().default(false), review: reviewStr.optional() }),
  example: { message: 'Launch home, services and contact pages' },
  before: checkedFor,
  async run(ctx, input) {
    const { batch } = ctx;
    await checkedFor(ctx, input);
    let last!: Omit<Check, 'of'> & { report: ValidateReport };
    const r = publish(ctx.site, ctx.actor.name, input.message, {
      review: input.review,
      reviewed: batch?.seen && { seen: batch.seen, steps: batch.steps },
      check(draft) {
        // Another process may have saved something since.
        const { at = ctx.platform.now().getTime(), report = validate(asItCounts(ctx, draft), checkOpts(ctx)) }: Partial<Check> = lastCheck(ctx) ?? {};
        last = { at, report };
        if (report.ok) return;
        if (!input.force) fail('publish_blocked', `Validation found ${report.errors.length} error(s); nothing was published.`, 'Fix the errors (see data.errors) and publish again.', undefined, { errors: report.errors.slice(0, 30) });
        if (!ctx.actor.scopes.includes('admin')) fail('forbidden', 'force:true needs scope "admin".', 'Fix the validation errors instead.', 'force');
      },
    });
    // It holds for the draft from which this version was made, and now that is live.
    checks.set(ctx.site, { ...last, of: stateOf(ctx, madeAt(ctx.site, r.snapshot).revision, r.snapshot) });
    if (batch) delete batch.seen; // a review stands for one publish
    ctx.platform.purge(ctx.site.slug);
    return { snapshot: r.snapshot, redirectsAdded: r.redirectsAdded, warnings: last.report.warnings.length, errorsForced: last.report.errors.length };
  },
});

define({
  name: 'rollback', title: 'Make an older snapshot live', scope: 'publish', write: true, openWorld: true,
  description: 'Points the live site at another snapshot (history.list), pictures and fonts included. Its scripts come along only with an admin token; otherwise the live ones stay, and scriptsKept names those that are different there. The draft is unchanged and still holds the newer state, so the next publish brings that back: take the mistake out of the draft with undo or revisions.revert, or bring the whole draft back with history.restore.',
  input: o({ snapshot: z.number().int().positive() }),
  example: { snapshot: 3 },
  run(ctx, input) {
    const from = publishedId(ctx.site);
    const scripts = rollback(ctx.site, ctx.actor, input.snapshot);
    ctx.platform.purge(ctx.site.slug);
    const live = loadPublished(ctx.site)!.scripts;
    const newer = [...ctx.site.scripts()].filter(([id, s]) => !live.has(id) || scriptHash(live.get(id)!) !== scriptHash(s)).map(([id]) => id);
    return { live: input.snapshot, previous: from, ...scripts, next: `The draft still holds the newer state${newer.length ? `, also of the scripts ${newer.join(', ')}` : ''}, and the next publish makes it live again. To bring the draft back too: history.restore {"snapshot":${input.snapshot}}.` };
  },
});

define({
  name: 'history.list', title: 'List published snapshots', scope: 'read',
  description: 'Every publish with its number, time, author and message, and which one is live. scriptsFrom: the scripts of the live site are those of that snapshot, because it was rolled back without an admin token. Newest first; next is the before of the page after this one, null at the end.',
  input: o({ limit: z.number().int().min(1).max(200).default(30), before: z.number().int().positive().optional().describe('Only snapshots with a smaller number: next of the page before') }),
  run(ctx, input) {
    const live = loadPublished(ctx.site);
    return { live: live?.snapshotId ?? null, ...(live?.scriptsFrom ? { scriptsFrom: live.scriptsFrom } : {}), ...snapshots(ctx.site, input.limit, input.before) };
  },
});

define({
  name: 'history.restore', title: 'Restore the draft from a snapshot', scope: 'publish', write: true,
  description: 'Replaces the draft with the content of a snapshot, undoing every edit since. Pages and entries with status draft are kept with their text, also those that the snapshot has as published; one whose address a restored page or entry needs, also a page and an article at the same address, gets a new slug, or the address of its type in place of its own (slug and path in the answer), and a section it shares with a restored page is copied under a new id. Entries that a ref field still needs, like the category of a draft article, are kept with their status when the snapshot does not have them. A locale that such a draft is written in stays enabled when the snapshot does not have it (locales in the answer), and a draft page whose parent is gone, or is below it in the snapshot, becomes a top-level page (parent in the answer). The notification settings (notifications.set) and who gets the leads, of the site and of each form, stay as they are; so do the scripts, unless an admin token restores (scriptsKept names those that are different in the snapshot). Answers with what it kept and removed. One undo takes the whole restore back. Publish afterwards to make it live.',
  input: o({ snapshot: z.number().int().positive() }),
  async run(ctx, input) {
    const r = restoreDraft(ctx.site, ctx.actor, input.snapshot);
    return { restoredFrom: input.snapshot, ...r, ...(await afterReverting(ctx)) };
  },
});

/** What a change of the draft tables does not reach: the name of the site in the instance, who gets the leads, and the files behind media records. `more`: what else there is to say. */
async function afterReverting(ctx: RunCtx, more: Remark[] = []): Promise<ReturnType<typeof remarks>> {
  const name = ctx.site.settings().name;
  if (ctx.platform.instance.sites().find((s) => s.slug === ctx.site.slug)?.name !== name) ctx.platform.instance.renameSite(ctx.site.slug, name);
  const settings = ctx.site.db.get<{ before: string }>("SELECT before FROM revisions WHERE entity='settings' AND step=? ORDER BY id LIMIT 1", ctx.site.step!.id);
  const forms = ctx.site.db.all<{ entity_id: string }>("SELECT DISTINCT entity_id FROM revisions WHERE entity='form' AND step=?", ctx.site.step!.id);
  const said = [...more, ...(settings ? [...hiddenRemarks(SettingsSchema.parse(decode('settings', settings.before)), ctx.site.loadDraft()), ...leadEmailRemarks(ctx.site)] : []), ...formRecipientRemarks(ctx.site, forms.map((r) => r.entity_id))];
  for (const r of ctx.site.db.all<{ entity_id: string }>("SELECT DISTINCT entity_id FROM revisions WHERE entity='media' AND step=?", ctx.site.step!.id)) {
    const m = ctx.site.media(r.entity_id);
    if (m && !(await hasOriginal(ctx.platform, ctx.site.slug, m))) said.push({ note: { code: 'original_gone', file: m.path }, text: `The file of "${m.path}" from that time is gone: it was replaced before Keelzen kept replaced files. The newer picture still shows; upload the old one again with overwrite:true.` });
  }
  return remarks(said);
}

define({
  name: 'undo', title: 'Undo your last changes', scope: 'content', write: true,
  description: 'Takes back your own latest draft changes (those of this token), newest first. One step is one command with everything it wrote; the commands of a batch count one by one. All steps or none. Called again, it goes further back. It refuses when somebody else changed the same record later, or when what comes back would have the address that another page or entry has now (address_taken). What was new goes away everywhere, also from a page where somebody else put it since; so does a language with what is written in it. uses names what else changed with it, like a page that lost something, and a warning says it: tell the owner. To know before: revisions.revert in a batch with ifUnchanged.undoes. To take an undo back: revisions.revert with the revision ids in the answer. The live site changes at the next publish.',
  input: o({ steps: z.number().int().min(1).max(50).default(1) }),
  example: { steps: 1 },
  async run(ctx, input) {
    const undone = undo(ctx.site, ctx.actor, input.steps);
    // What a language takes with it is said once, by hiddenRemarks.
    const more = [...new Set(undone.flatMap((x) => x.uses ?? []).filter((x) => keyOf(x.gone) !== 'settings:locales').map(useText))];
    const text = `More changed with it than what you had done: ${more.join(', ')}. Tell the owner. revisions.revert with the revision ids of this answer puts it back.`;
    return { undone, ...(await afterReverting(ctx, more.length ? [{ note: { code: 'used_elsewhere', by: more }, text }] : [])) };
  },
});

type ActorKind = 'person' | 'token' | 'app' | 'cli' | 'system';
/** `ended`: this app is no longer connected, or this token was revoked. */
interface MadeBy { id: string | null; kind: ActorKind; name: string; ended?: true; for?: { id: string; kind: ActorKind; name: string } }
const kindOf = (id: string): ActorKind => (id.startsWith('per_') ? 'person' : id.startsWith('tok_') ? 'token' : id.startsWith('app_') ? 'app' : 'cli');

/** Who made a change; undefined for one from before Keelzen kept that. An app from an older release is known as long as it is connected. */
function madeBy(ctx: RunCtx, r: RevisionRow): MadeBy | undefined {
  if (!r.step) return undefined;
  if (!r.step_actor) return { id: null, kind: 'system', name: 'Keelzen' };
  const id = r.step_actor, kind = kindOf(id);
  if (kind !== 'app') return { id, kind, name: r.actor };
  const now = r.step_app ? undefined : ctx.platform.oauth.apps(ctx.site.slug).find((a) => a.id === id);
  const app = r.step_app ? JSON.parse(r.step_app) as NonNullable<Step['app']> : now && { name: now.name, for: { id: now.keyId, name: now.key } };
  return { id, kind, name: app?.name ?? r.actor, ...(app?.for ? { for: { id: app.for.id, kind: kindOf(app.for.id), name: app.for.name } } : {}) };
}

/** One line of revisions.list. `needs`: the scope to take it back. */
const revisionView = (ctx: RunCtx) => {
  let active: Set<string> | undefined;
  const ended = ({ id, kind }: MadeBy) => (kind === 'app' || kind === 'token') && !(active ??= new Set([...ctx.platform.oauth.apps(ctx.site.slug), ...ctx.platform.instance.tokens()].map((x) => x.id))).has(id!);
  return (r: RevisionRow) => {
    const by = madeBy(ctx, r);
    return {
      id: r.id, at: r.at, actor: r.actor, ...(by ? { by: ended(by) ? { ...by, ended: true as const } : by } : {}), entity: r.entity, entityId: r.entity_id, change: changeOf(r), ...(r.step ? { step: r.step } : {}),
      needs: scopeFor(r.entity, decode(r.entity, r.before), decode(r.entity, r.after)),
    };
  };
};

define({
  name: 'revisions.revert', title: 'Take back a revision', scope: 'content', write: true,
  description: 'Puts the one record of a revision (revisions.list) back to what it was before it, as a new revision, whoever made the change and however long ago. Needs the scope of the original change. Refused when the record was changed again later: the error names the newer revisions, and force:true goes ahead and loses them. Also refused when another page or entry has the address of the record now (address_taken): give that one another slug first. with: more revisions to take back in the same go, all or none, like those of the sections of a page. A page and its sections hold together: a page that comes back brings the sections that are gone, for itself alone and under a free id when another section has theirs by now (copyOf names theirs), a section that goes away leaves the pages that list it, and one whose deletion is taken back has its place there again; along names what changed that way. uses, when there are any, names what else changed with it, as in revisions.get, like the setting legal.privacy when its page went away: tell the owner. Other records of the same command are named in the answer (sameCommand) and stay as they are. The live site changes at the next publish.',
  input: o({
    id: z.number().int().positive(), force: z.boolean().default(false),
    with: z.array(z.number().int().positive()).max(5000).optional().describe('More revisions to take back together with it'),
    keepSections: z.boolean().default(false).describe('For a page or entry that is there: its other fields go back, while sections that were made or deleted since stay as they are, but for those that this change itself put there or took off, and so does the order of the others when this change did not touch it; with force that order goes back too'),
  }),
  example: { id: 42 },
  async run(ctx, input) {
    const rows = [input.id, ...(input.with ?? [])].map((id) => revision(ctx.site, id)), uses = usesLost(ctx.site, ctx.actor, rows.map((r) => r.id));
    const done = revertRevisions(ctx.site, ctx.actor, rows.map((r) => r.id), input.force, input.keepSections);
    const r = rows[0]!;
    if (!done.length) {
      const [id, ...more] = languageBack(ctx.site, r);
      const language = id ? `, but for its language. That one goes back with everything that the same command changed: revisions.revert ${JSON.stringify({ id, ...(more.length ? { with: more } : {}) })}` : '';
      return { reverted: null, note: `Nothing changed: there is nothing left of revision ${r.id} (${r.entity} "${r.entity_id}") to take back${language}.` };
    }
    const is = (a: RevisionRow) => (b: Reverted) => a.entity === b.entity && a.entity_id === (b.copyOf ?? b.entityId);
    const asked = rows.flatMap((x) => done.find(is(x)) ?? []), [first = done[0]!, ...others] = new Set(asked);
    const along = done.filter((x) => x !== first && !asked.includes(x));
    const also = sameStep(ctx.site, r).filter((x) => x.id !== r.id && !done.some(is(x))).map(revisionView(ctx));
    return { reverted: input.id, ...first, ...(others.length ? { with: others } : {}), ...(along.length ? { along } : {}), ...(uses.length ? { uses } : {}), ...(also.length ? { sameCommand: also } : {}), ...(await afterReverting(ctx)) };
  },
});

/** The record before and after a revision. The code of a script is for admins, like scripts.get. */
function bodiesOf(ctx: RunCtx, r: RevisionRow): { before: string | null; after: string | null } {
  if (r.entity !== 'script' || hasScope(ctx.actor.scopes, 'admin')) return { before: bodyOf(r.entity, r.before), after: bodyOf(r.entity, r.after) };
  const shown = (text: string | null) => {
    if (text === null) return null;
    const { code, ...rest } = JSON.parse(text) as SiteScript;
    return JSON.stringify({ ...rest, bytes: scriptBytes(code) });
  };
  return { before: shown(r.before), after: shown(r.after) };
}

define({
  name: 'revisions.get', title: 'Read a revision', scope: 'read',
  description: 'One draft change with the record before and after it and as it is now (null: it was not there), whether it is undone already, the later changes of the record that revisions.revert would refuse to lose, and the other revisions of the same command. uses: what else changes when this revision, and those in with, are taken back. It stays without something that goes away (gone): another page than the one where the section was made that shows it by now, a menu that leads to the page; as "hidden": a page where the section is hidden with it; as "back": a page on which a section stands again that was deleted since.',
  input: o({ id: z.number().int().positive(), with: z.array(z.number().int().positive()).max(5000).optional().describe('As in revisions.revert; for uses') }),
  run(ctx, input) {
    const r = revision(ctx.site, input.id), rows = [r, ...(input.with ?? []).map((id) => revision(ctx.site, id))].sort((a, b) => a.id - b.id);
    const view = revisionView(ctx), undone = isUndone(ctx.site, r, rows);
    return { ...view(r), ...bodiesOf(ctx, r), now: bodiesOf(ctx, { ...r, after: nowOf(ctx.site, r, rows) }).after, uses: usesLost(ctx.site, ctx.actor, rows.map((x) => x.id)), undone, newer: undone ? [] : laterThan(ctx.site, r, rows).map(view), sameCommand: sameStep(ctx.site, r).filter((x) => x.id !== r.id).map(view) };
  },
});

define({
  name: 'revisions.list', title: 'List draft revisions', scope: 'read',
  description: 'Every draft change (newest first), with the record before and after it when withBodies is true. since:"live" gives those since the live version was published, a number those since that snapshot, a time those from then on. Filter by entity (page, section, entry, menu, tokens, settings…) and id. Page with limit and before (next = what to send as before, or null at the end); total counts all pages. by says who made a change: kind is person, token, app (connected by signing in; for = the person or token it acts for), cli (command line) or system (Keelzen itself, like the redirects of a publish). Revisions with the same step belong to one command. Take one back with revisions.revert.',
  input: o({
    since: z.union([z.literal('live'), z.number().int().positive(), z.string().datetime({ offset: true })]).optional().describe('"live", the number of a snapshot (history.list), or an ISO time with offset'),
    entity: z.string().optional(), id: z.string().optional(),
    limit: z.number().int().min(1).max(200).default(30), before: z.number().int().positive().optional().describe('Only revisions with a smaller id: next of the page before'),
    withBodies: z.boolean().default(false),
  }),
  example: { since: 'live', limit: 100 },
  run(ctx, input) {
    const snapshot = input.since === 'live' ? publishedId(ctx.site) : typeof input.since === 'number' ? input.since : null;
    const made = snapshot === null ? undefined : madeAt(ctx.site, snapshot);
    const time = typeof input.since === 'string' && input.since !== 'live' ? new Date(input.since).toISOString() : null;
    const where = '(? IS NULL OR entity=?) AND (? IS NULL OR entity_id=?) AND id>? AND (? IS NULL OR at>=?)';
    const params = [input.entity ?? null, input.entity ?? null, input.id ?? null, input.id ?? null, made?.revision ?? 0, time, time];
    const total = ctx.site.db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM ${REVISIONS} WHERE ${where}`, ...params)!.n;
    const rows = ctx.site.db.all<RevisionRow>(`SELECT * FROM ${REVISIONS} WHERE ${where} AND id<? ORDER BY id DESC LIMIT ?`, ...params, input.before ?? Number.MAX_SAFE_INTEGER, input.limit + 1);
    const page = rows.slice(0, input.limit);
    return {
      ...(made ? { since: { snapshot, at: made.at } } : {}),
      revisions: page.map((r) => ({ ...revisionView(ctx)(r), ...(input.withBodies ? bodiesOf(ctx, r) : {}) })),
      total, limit: input.limit, next: rows.length > page.length ? page.at(-1)!.id : null,
    };
  },
});
