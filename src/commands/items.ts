// Custom item types (services, team members, gallery items…) and their entries, per locale with linked translations.
import { z } from 'zod';
import { define, o, type RunCtx } from './registry.js';
import { checkSeo } from './content.js';
import { sayCall } from '../core/calls.js';
import { ItemTypeSchema, SeoSchema, idStr, localeStr, slugStr, type Entry, type EntryOutline, type ItemType } from '../core/schema.js';
import { fragmentProblems } from '../core/html/safe.js';
import { fail } from '../core/errors.js';
import { addressFor, freeName, mergePatch, slugify } from '../core/util.js';
import { ownPath, type AddressHolder, type UrlTable } from '../core/urls.js';
import { dateValue, entryDay, isEntryDate, today } from '../core/dates.js';
import { ofItsDay, withTextMoment } from '../core/words.js';
import { checkAbove, checkUnused, refGroups, resolveRef } from '../core/refs.js';
import { typesOnPages } from '../core/used-on.js';

const statusEnum = z.enum(['draft', 'published']);
const entryDate = z.string().refine(isEntryDate, 'A date is YYYY-MM-DD, or a full time with its offset like "2027-01-31T08:00:00-06:00"')
  .describe('YYYY-MM-DD, or a full time with its offset ("2027-01-31T08:00:00-06:00"). Shown and sorted by; it does not delay publishing.');

/** What an entry has beside the fields of its type: sent next to title by entries.create and entries.update, or by the first alone. */
const BESIDE_FIELDS = ['id', 'title', 'slug', 'path', 'date', 'changedAt', 'status', 'order', 'sections', 'seo'];
const AT_CREATE = ['type', 'locale', 'translationOf'];

function mustType(ctx: RunCtx, id: string): ItemType {
  const t = ctx.site.types().get(id);
  if (!t) fail('type_not_found', `No item type "${id}".`, 'Create it with types.set (blog.setup makes the types of a blog), or list types with types.list.', 'type');
  return t!;
}

/**
 * Check the fields that somebody sends against the type declaration; returns all fields of the entry as they are to be stored. Refs come as
 * id, slug or group and are stored as group. `had`: the fields as they are stored; none for a new entry. They stay unless they are sent, also
 * those that the type no longer has, and a ref to an entry that is gone.
 */
export function checkFields(ctx: RunCtx, t: ItemType, locale: string, fields: Record<string, unknown>, had?: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = { ...had };
  for (const [k, v] of Object.entries(fields)) {
    if (v === null || v === '') delete out[k];
    if (v === null && had) continue;
    const f = t.fields.find((x) => x.name === k);
    if (!f && (BESIDE_FIELDS.includes(k) || (!had && AT_CREATE.includes(k)))) {
      fail('field_unknown', `"${k}" is no field of type "${t.name}": every entry has it, and it belongs next to "title", not in "fields".`,
        `Send it there: ${had ? 'entries.update {"id":"…"' : 'entries.create {"type":"…","title":"…"'}${['id', 'type', 'title'].includes(k) ? '' : `,"${k}":${k === 'date' ? '"YYYY-MM-DD"' : '…'}`},"fields":{…}}.`, `fields.${k}`);
    }
    if (!f && k === 'url') fail('field_unknown', `"url" is no field of type "${t.name}": the address of an entry is made of the url of its type and its slug, or it has one of its own.`, 'Leave it out. For another address send "slug" or "path" next to "title".', 'fields.url');
    if (!f) fail('field_unknown', `Type "${t.name}" has no field "${k}".`, `Fields: ${t.fields.map((x) => x.name).join(', ') || '(none)'}. Add it with types.set.`, `fields.${k}`);
    if (v === null || v === '') continue;
    const bad = (why: string): never => fail('field_invalid', `Field "${k}" ${why}.`, `Send a valid ${f!.type} value.`, `fields.${k}`, { type: f!.type });
    switch (f!.type) {
      case 'number': case 'money': if (typeof v !== 'number' || !Number.isFinite(v)) bad('must be a number'); break;
      case 'bool': if (typeof v !== 'boolean') bad('must be true or false'); break;
      case 'date': if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}/.test(v)) bad('must be a date YYYY-MM-DD'); break;
      case 'select': if (!f!.options?.some((x) => x.slug === v)) bad(`must be one of: ${(f!.options ?? []).map((x) => x.slug).join(', ')}`); break;
      case 'image': if (typeof v !== 'string' || !/^\/media\/[^\s"<>]+$/.test(v)) bad('must be a /media/… path (media.upload)'); break;
      case 'url': if (typeof v !== 'string' || !/^(https?:\/\/|\/(?!\/)|tel:|mailto:)[^\s"<>]*$/.test(v)) bad('must be an http(s) URL, a site path, tel: or mailto:'); break;
      case 'ref': {
        if (Array.isArray(v) ? !f!.many || v.some((x) => typeof x !== 'string') : typeof v !== 'string') bad(f!.many ? 'must be a list of entry slugs or ids' : 'must be the slug or id of one entry');
        let all: EntryOutline[] | undefined;
        const targets = () => (all ??= ctx.site.outlines(f!.to));
        // What a ref stores names its entry most often by the id. Nobody has to look among all of the type for that: an import brings thousands of articles with thousands of tags.
        const isGroup = (x: string) => { const e = ctx.site.entry(x); return e?.type === f!.to && e!.group === x; };
        const groups = [...new Set((Array.isArray(v) ? v as string[] : [v as string]).map((x) => (isGroup(x) ? x : resolveRef(targets(), f!.to!, x, locale))
          ?? (refGroups(had?.[k]).includes(x) ? x : undefined)
          ?? fail('ref_not_found', `Field "${k}": there is no ${f!.to} entry "${x}".`, `Use a slug or id${targets().length ? ` (${[...new Set(targets().map((e) => e.slug))].slice(0, 20).join(', ')})` : ''}, or create it first: ${sayCall('entries.create', { type: f!.to, title: '…' })}.`, `fields.${k}`)))];
        if (groups.length) out[k] = f!.many ? groups : groups[0]; else delete out[k];
        continue;
      }
      case 'richtext': {
        if (typeof v !== 'string') bad('must be HTML text');
        const p = fragmentProblems(v as string);
        if (p.length) fail('unsafe_html', `Field "${k}": ${p[0]!.message}`, p[0]!.fix, `fields.${k}`);
        break;
      }
      default: if (typeof v !== 'string') bad('must be text');
    }
    out[k] = v;
  }
  for (const f of t.fields) if (f.required && (!had || f.name in fields) && (out[f.name] === undefined || out[f.name] === '')) fail('field_required', `Field "${f.name}" is required for ${t.name}.`, `Send fields.${f.name}.`, `fields.${f.name}`);
  return out;
}

/** An entry as it is to be stored may not be above its own parent. Looked at only when a parent was sent. */
function checkParent(ctx: RunCtx, e: Entry, sent: Record<string, unknown> | undefined): Entry {
  if (sent?.parent) checkAbove({ types: ctx.site.types(), entries: [...ctx.site.entries(e.type).filter((x) => x.id !== e.id), e] }, e);
  return e;
}

function siteLocale(ctx: RunCtx, locale?: string): string {
  const s = ctx.site.settings();
  const L = locale ?? s.defaultLocale;
  if (!s.locales.includes(L)) fail('locale_not_enabled', `Locale "${L}" is not enabled for this site.`, 'Add it with site.update {locales}.', 'locale');
  return L;
}

/** The address of an entry as it is in the answers: `path` is null when it has no page, `ownPath` tells that it is not the one of the type. */
const addressIn = (table: UrlTable, e: Entry) => ({ path: table.pathOf('entry', e.id) ?? null, ...(e.path ? { ownPath: true } : {}) });
const summary = (ctx: RunCtx, e: Entry) => ({ ...e, ...addressIn(ctx.site.addresses(), e) });

/** Letters that an address of its own can have. */
export const MAX_PATH = 500;
const entryPath = z.string().min(1).max(MAX_PATH).nullable().optional()
  .describe('An address of its own instead of the one that the url of the type makes: all of it, as visitors type it ("/guides/web/first-steps"). For what moves here from another website and keeps its address. In another language than the main one it starts with the language ("/vi/…"). null: the address of the type.');
function checkedPath(ctx: RunCtx, t: ItemType, locale: string, typed: string): string {
  if (!t.url && !t.template) fail('type_without_pages', `Entries of type "${t.name}" have no pages, so they have no address.`, 'First give the type a template, or a url (types.set).', 'path');
  return ownPath(typed, locale, ctx.site.settings());
}

define({
  name: 'types.list', title: 'List item types', scope: 'read',
  description: 'In their order, with the number of entries. usedOn: the pages, and the pages of entries, whose sections show entries of the type: as a list, through a component or card, or as the choices of a form; those with only a form come last and say form:true. sections names the sections on each, status says whether it is public. Empty: no section shows it; the page of an entry and the template of its type do not count.',
  input: o({}),
  run(ctx) {
    const d = ctx.site.loadDraft({ brief: true });
    const usedOn = typesOnPages(d, ctx.site.addresses());
    return {
      types: [...d.types].map(([id, t]) => ({ id, ...t, order: t.order ?? 0, entries: d.entries.filter((e) => e.type === id).length, usedOn: usedOn.get(id) ?? [] }))
        .sort((a, b) => a.order - b.order || (a.id < b.id ? -1 : 1)),
    };
  },
});

define({
  name: 'types.set', title: 'Create or replace an item type', scope: 'design', write: true,
  description: 'Declare fields (text, richtext, number, money, bool, date, select, image, url, ref). ref links to entries of the type in "to" (many:true = a list) and follows the language of the page. kind makes a type part of a blog (blog.setup does it for you). url: pattern for entry pages ("/services/{slug}"); omit for list-only types (price items). Refused (address_taken) when an entry would then have the address of a page or of another entry. card/template: component names for list cards and entry pages. The whole definition is replaced; only order stays when you leave it out.',
  input: o({ id: idStr, def: ItemTypeSchema }),
  example: { id: 'service', def: { name: 'Service', fields: [{ name: 'category', label: 'Category', type: 'select', options: [{ slug: 'brakes', name: 'Brakes' }, { slug: 'tires', name: 'Tires' }] }, { name: 'price', label: 'Price', type: 'money', required: true }, { name: 'duration', label: 'Minutes', type: 'number' }, { name: 'photo', label: 'Photo', type: 'image' }], sort: 'order' } },
  run(ctx, input) {
    const names = input.def.fields.map((f) => f.name);
    if (new Set(names).size !== names.length) fail('duplicate_field', 'Field names must be unique.', 'Rename the duplicate.', 'def.fields');
    if (names.some((n) => ['title', 'slug', 'url', 'date', 'id'].includes(n))) fail('reserved_field', 'Field names title, slug, url, date and id are built in.', 'Rename the field.', 'def.fields');
    if (input.def.url && !input.def.url.includes('{slug}') && !input.def.url.includes('{id}')) fail('invalid_url_pattern', 'The url pattern must contain {slug} or {id}.', 'Example: "/services/{slug}".', 'def.url');
    for (const f of input.def.fields) if (f.type === 'ref' && f.to !== input.id && !ctx.site.types().has(f.to ?? '')) fail('ref_type_unknown', `Field "${f.name}" is a ref, but "to" names no item type${f.to ? ` ("${f.to}")` : ''}.`, 'Set "to" to the id of an item type (types.list); create that type first.', 'def.fields');
    ctx.site.putType(ctx.actor.name, input.id, { ...input.def, sort: input.def.sort ?? (input.def.kind === 'article' ? '-date' : 'order') });
    return { id: input.id, ...ctx.site.types().get(input.id)! };
  },
});

define({
  name: 'types.delete', title: 'Delete an item type', scope: 'design', write: true,
  description: 'Only when it has no entries (delete them first) and no ref field of another type points to it; the error names type and field.',
  input: o({ id: idStr }),
  run(ctx, input) {
    if (ctx.site.outlines(input.id).length) fail('type_in_use', `Type "${input.id}" still has entries.`, 'Delete its entries first (entries.delete).', 'id');
    ctx.site.deleteType(ctx.actor.name, input.id);
    return { deleted: input.id };
  },
});

define({
  name: 'entries.list', title: 'List entries', scope: 'read',
  description: 'Entries of a type (draft), ordered by locale, order, title. Filters: locale, status, q (text in title, slug, own address or field values). Page with offset/limit (next = offset of the next page or null). ownPath:true: the entry has an address of its own (path of entries.update).',
  input: o({
    type: idStr, locale: localeStr.optional(), status: statusEnum.optional(), q: z.string().min(1).max(100).optional(),
    limit: z.number().int().min(1).max(1000).default(200), offset: z.number().int().min(0).default(0),
  }),
  example: { type: 'service', limit: 50 },
  run(ctx, input) {
    mustType(ctx, input.type);
    const { type, locale, status, offset, limit } = input, q = input.q?.toLowerCase(), table = ctx.site.addresses();
    // SQLite writes only the letters of English small, so a search looks through all of them.
    const found = q && ctx.site.entriesOf(type, { locale, status }).entries.filter((e) => `${e.title}\n${e.slug}\n${e.path ?? ''}\n${JSON.stringify(e.fields)}`.toLowerCase().includes(q));
    const { entries, total } = found ? { entries: found.slice(offset, offset + limit), total: found.length } : ctx.site.entriesOf(type, input);
    return {
      entries: entries.map((e) => ({ id: e.id, locale: e.locale, group: e.group, slug: e.slug, title: e.title, status: e.status, ...(e.date ? { date: e.date } : {}), order: e.order, updatedAt: e.updatedAt, ...(e.textAt ? { textAt: e.textAt } : {}), fields: e.fields, ...addressIn(table, e) })),
      total, offset, limit, next: offset + entries.length < total ? offset + entries.length : null,
    };
  },
});

define({
  name: 'entries.get', title: 'Read an entry', scope: 'read',
  description: 'updatedAt is the last save. textAt: when its words changed last (title, text and richtext fields), where something else was saved since, like a tag, a picture or the status; the date of an entry that got one of the past, until somebody writes in it. Articles show that day as their last change, to readers and to search engines. changedAt: somebody has set it. guid: what the feed of its former website called an article, and the feed here too.',
  input: o({ id: idStr }),
  run(ctx, input) {
    const e = ctx.site.entry(input.id);
    if (!e) fail('entry_not_found', `No entry "${input.id}".`, 'List entries with entries.list.', 'id');
    return { ...summary(ctx, e!), translations: ctx.site.entries(e!.type).filter((x) => x.group === e!.group).map((x) => ({ id: x.id, locale: x.locale, status: x.status })) };
  },
});

const createInput = o({
  type: idStr, id: idStr.optional(), title: z.string().min(1).max(200), slug: slugStr.optional(), path: entryPath, locale: localeStr.optional(), status: statusEnum.default('published'),
  fields: z.record(z.string(), z.unknown()).default({}), sections: z.array(idStr).default([]), seo: SeoSchema.default({}), date: entryDate.optional(),
  changedAt: entryDate.optional().describe('When its words changed last, for a text that is older than today: from its date until now. Without it, a text with a date of the past is of that date'),
  order: z.number().int().default(0), translationOf: idStr.optional(),
});

/** The moment of the last change that somebody sets: from the date of the entry until now. */
function setMoment(ctx: RunCtx, at: string, date: string | undefined): Pick<Entry, 'textAt' | 'changedAt'> {
  const { timezone } = ctx.site.settings(), from = date && isEntryDate(date) ? entryDay(date, timezone) : undefined, late = dateValue(at, timezone) > ctx.platform.now().getTime();
  if (late || (from && entryDay(at, timezone) < from)) {
    fail('invalid_input', `The words of this entry cannot have changed ${late ? 'in the future' : 'before its date'}.`, from ? `changedAt goes from the date of the entry, ${from}, until now.` : 'changedAt is a day or a time that is over.', 'changedAt');
  }
  return { textAt: at, changedAt: at };
}

type NewEntry = z.input<typeof createInput>;
/** A new entry as it is to be stored, with everything checked beside its address. Stores nothing. */
export function newEntry(ctx: RunCtx, given: NewEntry): Entry {
  const input = createInput.parse(given);
  const t = mustType(ctx, input.type);
  const L = siteLocale(ctx, input.locale);
  const s = ctx.site.settings();
  const def = s.defaultLocale;
  const path = input.path ? checkedPath(ctx, t, L, input.path) : undefined;
  const base = input.slug || slugify(input.title);
  const suffix = L === def ? '' : '-' + L.toLowerCase();
  // Slugs only matter in URLs: suffix a derived slug (or any slug that is in none: of a list-only type, beside an own address) instead of
  // failing. A title that gives none has the type with a number as slug and as id, so both are free.
  const holder = (x: string) => ctx.site.entryNamed(input.type, L, x), taken = (x: string) => !!holder(x);
  const slug = !base ? addressFor('', input.type, (x) => taken(x) || !!ctx.site.entry(x + suffix), ctx.site.outlines(input.type).filter((e) => e.locale === L).length + 1) : !input.slug || !t.url || path ? freeName(base, taken) : base;
  const other = holder(slug);
  if (other) fail('slug_taken', `Slug "${slug}" is already used by the ${input.type} entry "${other.id}" ("${other.title}") in locale "${L}"; entries of this type have pages at ${t.url}, so the URL must be unique.`, 'Choose another slug, or leave slug out to get a free one.', 'slug', { holder: { kind: 'entry', id: other.id, title: other.title } satisfies AddressHolder });
  const id = input.id ?? freeName(base ? `${input.type}-${slug}` : slug, (x) => !!ctx.site.entry(x), { suffix });
  if (ctx.site.entry(id)) fail('entry_exists', `Entry "${id}" already exists.`, 'Use entries.update.', 'id');
  let group = id;
  if (input.translationOf) {
    const src = ctx.site.entry(input.translationOf);
    if (!src) fail('entry_not_found', `No entry "${input.translationOf}".`, 'Check translationOf.', 'translationOf');
    group = src!.group;
  }
  for (const x of input.sections) if (ctx.site.section(x) === undefined) fail('section_not_found', `No section "${x}".`, 'Create it with sections.create.', 'sections');
  const date = input.date ?? (t.kind === 'article' ? today(ctx.platform.now(), s.timezone) : undefined);
  const e: Entry = { id, type: input.type, locale: L, slug, ...(path ? { path } : {}), title: input.title, group, status: input.status, fields: checkFields(ctx, t, L, input.fields), sections: input.sections, seo: checkSeo(input.seo, input.seo, 'seo'), ...(date ? { date } : {}), order: input.order, updatedAt: ctx.site.iso(), ...(input.changedAt ? setMoment(ctx, input.changedAt, date) : {}) };
  return checkParent(ctx, e, input.fields);
}
export function createEntry(ctx: RunCtx, input: NewEntry) {
  const made = newEntry(ctx, input), e = ctx.site.putEntry(ctx.actor.name, made.changedAt ? made : ofItsDay(made, ctx.site.settings().timezone)), base = input.slug || slugify(input.title);
  return { ...summary(ctx, e), ...(base && e.slug !== base ? { slugAdjusted: { asked: base, used: e.slug } } : {}) };
}

define({
  name: 'entries.create', title: 'Create an entry', scope: 'content', write: true, additive: true, atomic: true,
  description: 'Fields are checked against the type. A ref field takes slugs or ids of entries. date stands next to title, not in fields; an article without it gets today\'s date. Link translations with translationOf. sections: optional extra sections on the entry page. Slugs are unique per type and locale: a slug made from the title gets "-2", "-3"… when taken, and a title without Latin letters (美甲) gives the type with a number, "service-4", so send a slug that says it where entries have pages ("mei-jia"); an explicit slug that is taken is an error only for types with entry pages (url), list-only types get the suffix too (see slugAdjusted in the answer). path gives the entry an address of its own, for example the one that it had on another website; then a taken slug gets the suffix too. Refused (address_taken) when a page or an entry of another type has the address; the error names it.',
  input: createInput,
  example: { type: 'service', title: 'Brake check', fields: { category: 'brakes', price: 45, duration: 30 }, order: 2 },
  run: createEntry,
});

/** What of an entry can be changed beside its address and its status. */
export const ENTRY_CHANGE = {
  title: z.string().min(1).max(200).optional(), fields: z.record(z.string(), z.unknown()).optional(), sections: z.array(idStr).optional(),
  seo: z.record(z.string(), z.unknown()).optional(), date: entryDate.nullable().optional(), order: z.number().int().optional(),
  changedAt: z.string().refine((s) => s === 'keep' || isEntryDate(s), 'Send "keep", YYYY-MM-DD, or a full time with its offset like "2027-01-31T08:00:00-06:00"').optional()
    .describe('For a correction that brings nothing new to a reader: "keep" leaves the day of the last change (textAt) as it is, though the words change. A day or a time sets it, from the date of the entry until now; it stays until other words are saved'),
};
type EntryChange = z.infer<z.ZodObject<typeof ENTRY_CHANGE>> & Partial<Pick<Entry, 'slug' | 'status'>> & { path?: string | null };
/** The entry with these changes, checked as when they are stored. Stores nothing. */
export function changedEntry(ctx: RunCtx, entry: Entry, input: EntryChange): Entry {
  const { textAt: _, changedAt: __, ...e } = entry;
  const next: Entry = {
    ...e, fields: input.fields ? checkFields(ctx, mustType(ctx, e.type), e.locale, input.fields, e.fields) : e.fields,
    // The one that it has is not checked again: it stays when the languages of the site change.
    ...(input.path && input.path !== e.path ? { path: checkedPath(ctx, mustType(ctx, e.type), e.locale, input.path) } : {}),
    ...(input.title !== undefined ? { title: input.title } : {}),
    ...(input.slug !== undefined ? { slug: input.slug } : {}),
    ...(input.status !== undefined ? { status: input.status } : {}),
    ...(input.sections !== undefined ? { sections: input.sections } : {}),
    ...(input.order !== undefined ? { order: input.order } : {}),
    seo: input.seo ? checkSeo(SeoSchema.parse(mergePatch(e.seo, input.seo)), input.seo, 'seo') : e.seo,
    updatedAt: ctx.site.iso(),
  };
  if (input.date === null) delete next.date; else if (input.date) next.date = input.date;
  if (input.path === null) delete next.path;
  if (input.changedAt === 'keep') return checkParent(ctx, withTextMoment(next, entry, undefined, ctx.site.settings().timezone, true), input.fields);
  return checkParent(ctx, input.changedAt ? { ...next, ...setMoment(ctx, input.changedAt, next.date) } : next, input.fields);
}

define({
  name: 'entries.update', title: 'Update an entry', scope: 'content', write: true, atomic: true,
  description: 'fields and seo merge (null deletes a field). Only the fields you send are checked: the value of a field that the type no longer has stays until you send it as null. date, slug, path and status stand next to title, not in fields. path: an address of its own, which stays when the slug changes; null goes back to the address of the type. When a published address changes, the next publish leads the old one to it (301). A slug or path that leads to an address in use is refused. ifUpdatedAt: the updatedAt of the version you read (entries.get); refused (entry_changed) when the entry was saved again since.',
  input: o({
    id: idStr, slug: slugStr.optional(), path: entryPath, status: statusEnum.optional(), ...ENTRY_CHANGE,
    ifUpdatedAt: z.string().max(40).optional(),
  }),
  example: { id: 'service-brake-check', fields: { price: 48 } },
  run(ctx, input) {
    const e = ctx.site.entry(input.id);
    if (!e) fail('entry_not_found', `No entry "${input.id}".`, 'List entries with entries.list.', 'id');
    if (input.ifUpdatedAt !== undefined && input.ifUpdatedAt !== e!.updatedAt) fail('entry_changed', `Entry "${input.id}" was saved again at ${e!.updatedAt}. Nothing was changed.`, 'Read it with entries.get, check what is new, and send the updatedAt of that version.', 'ifUpdatedAt');
    return summary(ctx, ctx.site.putEntry(ctx.actor.name, changedEntry(ctx, e!, input)));
  },
});

define({
  name: 'entries.delete', title: 'Delete an entry', scope: 'content', write: true, atomic: true,
  description: 'Refused while other entries refer to it with a ref field (articles of a category); the error names them.',
  input: o({ id: idStr }),
  run(ctx, input) {
    const e = ctx.site.entry(input.id);
    if (!e) fail('entry_not_found', `No entry "${input.id}".`, 'List entries with entries.list.', 'id');
    checkUnused(e!, ctx.site.entries(), ctx.site.types());
    ctx.site.deleteEntry(ctx.actor.name, input.id);
    return { deleted: input.id };
  },
});
