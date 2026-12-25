// Glue between stored site data and the pure form functions (forms.ts): entries as option sources, the live definition of
// a form, and the effective notification recipients.
import { resolveFormDef, type EntryCtx, type FormDef, type ResolvedForm } from './forms.js';
import { bookingHours } from './hours.js';
import { loadPublished } from './publish.js';
import { pick } from '../i18n/index.js';
import type { Entry } from './schema.js';
import type { Site, SiteData } from './site.js';

/**
 * Entries of a site view as records for resolveFormDef. Entry meta lives under reserved keys (_id, _slug, _title, _locale,
 * _group = translation group, _order) so it never collides with a field of the same name; the plain keys id, slug and title
 * (reserved field names) are kept for valueField/labelField, and group/order/locale are filled from meta only when the type
 * has no field with that name. Select fields are replaced by their option name in the entry's locale. Published entries only
 * (drafts too in a draft view) in the languages that are on, ordered by order/title with the default-locale record first in each translation group.
 * With them the opening hours of that view, which a form with openHours "business" follows.
 */
export function formEntries(d: Pick<SiteData, 'snapshotId' | 'settings' | 'types'> & { entries: Entry[] | ((type: string) => Entry[]) }): EntryCtx {
  const { defaultLocale: def, locales } = d.settings;
  return {
    hours: bookingHours(d.settings.business),
    entries(type: string) {
      const t = d.types.get(type);
      const list = (typeof d.entries === 'function' ? d.entries(type) : d.entries)
        .filter((e) => e.type === type && locales.includes(e.locale) && (d.snapshotId === null || e.status === 'published'))
        .sort((a, b) => (a.locale === def ? 0 : 1) - (b.locale === def ? 0 : 1) || a.order - b.order || a.title.localeCompare(b.title));
      return list.map((e) => {
        const fields: Record<string, unknown> = { ...e.fields };
        for (const f of t?.fields ?? []) {
          if (f.type !== 'select' || typeof fields[f.name] !== 'string') continue;
          const opt = f.options?.find((o) => o.slug === fields[f.name]);
          if (opt) fields[f.name] = pick(opt.name, e.locale, d.settings) || opt.slug;
        }
        return {
          locale: e.locale, group: e.group, order: e.order, ...fields,
          id: e.id, slug: e.slug, title: e.title,
          _id: e.id, _slug: e.slug, _title: e.title, _locale: e.locale, _group: e.group, _order: e.order,
        };
      });
    },
  };
}

/** The same of the draft, of which a form needs only the types that it names. */
export const draftEntries = (site: Site): EntryCtx => formEntries({ snapshotId: null, settings: site.settings(), types: site.types(), entries: (type) => site.entries(type) });

/**
 * A form as visitors see it: from the published snapshot, options and opening hours resolved. A form of the draft is none of theirs.
 * `draft`: also one that was never published, for somebody who may see the draft, and for a request that was already taken.
 */
export function liveForm(site: Site, id: string, { draft: withDraft = false }: { draft?: boolean } = {}): ResolvedForm | undefined {
  const live = loadPublished(site);
  const fromLive = live?.forms.get(id);
  if (fromLive && live) return resolveFormDef(fromLive, formEntries(live));
  const draft = withDraft ? site.forms().get(id) : undefined;
  return draft ? resolveFormDef(draft, draftEntries(site)) : undefined;
}

/** Ids of the forms that a piece of HTML places. */
export const formsIn = (html: string): string[] => [...html.matchAll(/<kz-form\b[^>]*?\sname\s*=\s*["']?([a-z0-9-]+)/gi)].map((m) => m[1]!);

/** The forms on the site: placed in a section or component of the live version or of the draft. */
export function placedForms(site: Site): FormDef[] {
  const live = loadPublished(site);
  const draft = site.db.all<{ html: string }>('SELECT html FROM sections').map((r) => r.html).concat([...site.components().values()].map((c) => c.html));
  const ids = new Set([...draft, ...(live ? [...live.sections.values(), ...[...live.components.values()].map((c) => c.html)] : [])].flatMap(formsIn));
  const forms = site.forms();
  return [...ids].flatMap((id) => forms.get(id) ?? live?.forms.get(id) ?? []);
}

/** Site meta: the business email that an admin approved as recipient of leads; "" = none. */
const APPROVED_EMAIL = 'notify.business_email';
export const businessEmail = (s: SiteData['settings']): string => (typeof s.business?.email === 'string' && s.business.email.includes('@') ? s.business.email : '');
const notifying = (s: SiteData['settings']) => (s.notifications?.provider ?? 'none') !== 'none';

/**
 * From now on leads without other recipients go to the business email as it is in the settings now. Only for callers with admin
 * scope: notification settings work at once, while business.email is a draft setting that design scope, undo and restore change.
 */
export const approveBusinessEmail = (site: Site): void => site.setMeta(APPROVED_EMAIL, businessEmail(site.settings()));

/**
 * The recipient when neither the form nor notifications.to names one. While notifications are on: the approved business email.
 * While they are off nobody has approved one, and `settings` tells who it would be.
 */
export function fallbackRecipient(site: Site, settings = site.settings()): string {
  return notifying(site.settings()) ? site.meta(APPROVED_EMAIL) ?? '' : businessEmail(settings);
}

/** Site meta, one row per form: the recipients that an admin approved for it, as a JSON list; [] or no row: the default ones. */
const approvedKey = (form: string) => `notify.form:${form}`;

/**
 * From now on the leads of this form go to its notify.to as it is in `def`, or to the default recipients when it names none. Only
 * for callers with admin scope: everybody with content scope changes forms, and undo and restore bring old ones back.
 */
export const approveFormRecipients = (site: Site, def: FormDef): void => site.setMeta(approvedKey(def.id), JSON.stringify(def.notify?.to ?? []));

/** Whether two lists name the same recipients. */
export const sameRecipients = (a: string[], b: string[]): boolean => [...new Set(a)].sort().join() === [...new Set(b)].sort().join();

/** The recipients that a form names and that do not get its leads, because no admin has approved them. */
export function unapprovedRecipients(def: FormDef, site: Site): string[] {
  const own = def.notify?.to ?? [];
  return own.length && !sameRecipients(own, recipientsFor(def, site)) ? own : [];
}

const named = (list: string[]) => list.map((x) => `"${x}"`).join(', ');

/** A remark on something that was done: `text` for agents, `note` for a screen, which says it in the words and the language of its reader. */
export interface Remark { text: string; note: { code: string } & Record<string, string | string[]> }
/** Remarks as they stand in the answer of a command. */
export const remarks = (list: Remark[]) => (list.length ? { warnings: list.map((x) => x.text), notes: list.map((x) => x.note) } : {});

/** What to say when these forms name other recipients than those who get their leads. */
export function formRecipientRemarks(site: Site, ids: string[]): Remark[] {
  const forms = site.forms();
  return ids.flatMap((id) => {
    const def = forms.get(id);
    if (!def) return [];
    const own = def.notify?.to ?? [], to = recipientsFor(def, site);
    if (sameRecipients(own.length ? own : defaultRecipients(site), to)) return [];
    const approve = JSON.stringify({ id, patch: { notify: own.length ? { to: own } : null } });
    return [{ note: { code: 'form_recipients', form: id, ...(def.kind ? { kind: def.kind } : {}) }, text: `Form "${id}" names ${named(own) || 'no recipients of its own'} now, but its leads still go to ${named(to) || 'nobody'}: who gets them changes only with an admin token, forms.update ${approve}.` }];
  });
}

/** What to say when the business email was changed and leads still go to the one before. */
export function leadEmailRemarks(site: Site): Remark[] {
  const s = site.settings();
  const now = businessEmail(s), to = fallbackRecipient(site);
  if (s.notifications?.to?.length || now === to) return [];
  return [{ note: { code: 'leads_elsewhere', now, to }, text: `business.email is ${now ? `"${now}"` : 'empty'} now, but leads still go to ${to ? `"${to}"` : 'nobody'}: who gets them changes only with an admin token, notifications.set {"to":${now ? 'null} (null = the business email as it is now)' : '["owner@example.com"]}'}.` }];
}

/** Who gets the leads of a form without recipients of its own: notifications.to as set now, else the business email (fallbackRecipient). */
export function defaultRecipients(site: Site, settings = site.settings()): string[] {
  const to = site.settings().notifications?.to;
  if (to?.length) return to;
  const e = fallbackRecipient(site, settings);
  return e ? [e] : [];
}

/**
 * Where the leads of a form go; every notification and export asks here. The recipients that an admin approved for the form, else
 * the default ones. What the definition itself names never counts by itself: whoever may write forms could have named it.
 * `settings`: those of the view the form is from, when it is not the draft.
 */
export function recipientsFor(def: FormDef, site: Site, settings = site.settings()): string[] {
  const approved = JSON.parse(site.meta(approvedKey(def.id)) ?? '[]') as string[];
  return approved.length ? approved : defaultRecipients(site, settings);
}

/** A form with optionsFrom and opening hours resolved and effective recipients filled in (static export, forms.json). */
export function exportForm(def: FormDef, site: Site, d: SiteData, warnings?: string[]): ResolvedForm {
  const r = resolveFormDef(def, formEntries(d), warnings);
  const to = recipientsFor(r, site, d.settings);
  if (!to.length && !r.notify) return r;
  return { ...r, notify: { ...(r.notify ?? {}), to } };
}
