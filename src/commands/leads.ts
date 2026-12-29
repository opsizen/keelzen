// Forms (definitions, presets), leads (status, notes, CSV export) and lead notifications (provider, secret, test).
import { z } from 'zod';
import { define, o, type RunCtx } from './registry.js';
import { BookingSchema, FormDefSchema, FormFieldSchema, NotifySchema, NotificationsSchema, emailStr, idStr, localized, FORM_KINDS, type Localized, type Settings } from '../core/schema.js';
import { csvOf } from '../core/csv.js';
import { fail } from '../core/errors.js';
import { hasScope } from '../core/instance.js';
import { isPlainObject, mergePatch, stableJson } from '../core/util.js';
import { normalizeFormDef, resolveFormDef, validTimeZone, type FormDef, type FormField } from '../core/forms.js';
import { approveBusinessEmail, approveFormRecipients, businessEmail, draftEntries, fallbackRecipient, formRecipientRemarks, formsIn, recipientsFor, remarks, type Remark, sameRecipients, unapprovedRecipients } from '../core/form-data.js';
import { leadRows } from '../core/notify.js';
import { bookingHours } from '../core/hours.js';
import { leadFromRow, LEAD_STATUSES, type LeadRow } from '../core/leads.js';
import { NOTIFY_SECRET } from '../core/notifier.js';
import { products } from '../core/shop.js';
import { t, type MessageKey } from '../i18n/index.js';
import { EXAMPLES } from '../core/starter.js';

// ---------- forms ----------

/** A UI string in every site locale: a plain string for one locale, else {locale: text}. */
function loc(s: Settings, key: MessageKey): Localized {
  if (s.locales.length === 1) return t(s.locales[0]!, key);
  return Object.fromEntries(s.locales.map((l) => [l, t(l, key)]));
}

function mustForm(ctx: RunCtx, id: string): FormDef {
  const f = ctx.site.forms().get(id);
  if (!f) fail('form_not_found', `No form "${id}".`, 'List forms with forms.list, or create one with forms.create.', 'id');
  return f!;
}

/** Preset definitions. booking: name, phone, email (optional), service (from item type entries), date, time, notes. */
function presetDef(ctx: RunCtx, preset: 'booking' | 'contact', id: string): { def: FormDef; warnings: string[] } {
  const s = ctx.site.settings();
  const warnings: string[] = [];
  const L = (k: MessageKey) => loc(s, k);
  if (preset === 'contact') {
    return { warnings, def: { id, kind: 'contact', submitLabel: L('preset.send'), fields: [
      { name: 'name', type: 'text', label: L('preset.name'), required: true, width: 'half' },
      { name: 'phone', type: 'tel', label: L('preset.phone'), required: true, width: 'half' },
      { name: 'email', type: 'email', label: L('preset.email') },
      { name: 'message', type: 'textarea', label: L('preset.message'), required: true },
    ] } };
  }
  const types = ctx.site.types();
  const typeId = ['services', 'service'].find((x) => types.has(x));
  if (!typeId) warnings.push('No item type "services" yet: the service field shows a text box until you create it (types.set) and add entries.');
  const type = typeId ? types.get(typeId) : undefined;
  // Group options by a field named category or group, else by the first select field of the type.
  const groupField = (type?.fields.find((f) => f.name === 'category' || f.name === 'group') ?? type?.fields.find((f) => f.type === 'select'))?.name;
  const def: FormDef = {
    id, kind: 'booking', submitLabel: L('preset.book'),
    booking: { timezone: s.timezone, openHours: 'business', slotMinutes: 30, leadTimeMinutes: 60, maxDaysAhead: 60 },
    fields: [
      { name: 'name', type: 'text', label: L('preset.name'), required: true, width: 'half' },
      { name: 'phone', type: 'tel', label: L('preset.phone'), required: true, width: 'half' },
      { name: 'email', type: 'email', label: L('preset.email'), width: 'full' },
      { name: 'service', type: 'select', label: L('preset.service'), required: true, optionsFrom: { type: typeId ?? 'services', ...(groupField ? { groupField } : {}) } },
      { name: 'date', type: 'date', label: L('preset.date'), required: true, width: 'half' },
      { name: 'time', type: 'time', label: L('preset.time'), required: true, width: 'half' },
      { name: 'notes', type: 'textarea', label: L('preset.notes'), placeholder: L('preset.notes_ph'), maxLength: 1000 },
    ],
  };
  if (s.timezone === 'UTC') warnings.push('The site time zone is UTC: set settings.timezone (for example "America/Chicago") so booking dates and times are checked in local time.');
  return { def, warnings };
}

/** Rules zod cannot express. Throws on errors; returns warnings. */
function checkFormDef(ctx: RunCtx, def: FormDef): string[] {
  const warnings: string[] = [];
  const names = def.fields.map((f) => f.name);
  const dup = names.find((n, i) => names.indexOf(n) !== i);
  if (dup) fail('duplicate_field', `Field "${dup}" appears twice.`, 'Field names must be unique; rename one.', 'fields');
  const types = ctx.site.types();
  def.fields.forEach((f: FormField, i) => {
    const at = `fields.${i}`;
    if ((f.type === 'select' || f.type === 'radio') && !f.options?.length && !f.optionsFrom) fail('options_required', `Field "${f.name}" (${f.type}) needs options or optionsFrom.`, 'Add options: [{"value":"brakes","label":"Brake check"}] or optionsFrom: {"type":"services"}.', at);
    if (f.optionsFrom && !types.has(f.optionsFrom.type)) warnings.push(`Field "${f.name}": item type "${f.optionsFrom.type}" does not exist yet (types.set); until it has entries the field renders as a text box.`);
    if (f.pattern) {
      try { new RegExp(`^(?:${f.pattern})$`, 'u'); } catch { fail('invalid_pattern', `Field "${f.name}": pattern is not a valid regular expression.`, 'Use JavaScript regex syntax without slashes, e.g. "[0-9]{5}".', `${at}.pattern`); }
    }
    for (const k of ['min', 'max'] as const) {
      const v = f[k];
      if (v === undefined) continue;
      const bad = (why: string) => fail('invalid_limit', `Field "${f.name}": ${k} ${why}.`, 'Fix or remove it.', `${at}.${k}`);
      if (f.type === 'number' && typeof v !== 'number') bad('must be a number');
      if (f.type === 'date' && typeof v === 'string' && !/^\d{4}-\d{2}-\d{2}$/.test(v)) bad('must be "YYYY-MM-DD" or a number of days from today');
      if (f.type === 'time' && (typeof v !== 'string' || !/^\d{2}:\d{2}$/.test(v))) bad('must be "HH:MM"');
      if (f.type === 'datetime' && (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(v))) bad('must be "YYYY-MM-DDTHH:MM"');
    }
  });
  if (def.booking) {
    if (!validTimeZone(def.booking.timezone)) fail('invalid_timezone', `Unknown time zone "${def.booking.timezone}".`, 'Use an IANA name like "America/Chicago".', 'booking.timezone');
    const { openHours: own } = def.booking;
    const { business } = ctx.site.settings();
    const follows = own === 'business';
    const limited = follows ? !!bookingHours(business) : !!own?.length;
    if (!follows) for (const [i, r] of (own ?? []).entries()) if (r.open >= r.close) fail('invalid_hours', `openHours[${i}]: open ${r.open} must be before close ${r.close}.`, 'Split overnight hours into two rows.', `booking.openHours.${i}`);
    if (!def.fields.some((f) => f.type === 'date' || f.type === 'datetime')) warnings.push('Booking form without a date or datetime field: booking rules have nothing to check.');
    if (!limited && def.fields.some((f) => f.type === 'time' || f.type === 'datetime')) warnings.push(`${follows ? 'The site has no opening hours yet' : 'booking.openHours is empty'}: any day and time is accepted. Set settings.business.hours (site.update)${follows ? '' : ' and booking.openHours "business"'}, or send rows in booking.openHours.`);
    if (limited && business.hoursUnlisted === 'unknown' && !def.booking.closedMessage) warnings.push('Some days have unknown hours (business.hoursUnlisted "unknown"), but visitors who pick such a day are told "We are closed on this day". Set booking.closedMessage, e.g. "Please call us to book this day."');
  }
  const emailField = (n: string | undefined, at: string) => {
    if (n && def.fields.find((f) => f.name === n)?.type !== 'email') fail('invalid_notify', `${at} must name an email field of this form ("${n}" is not one).`, 'Add an email field or fix the name.', at);
  };
  emailField(def.notify?.replyToField, 'notify.replyToField');
  emailField(def.notify?.autoReply?.field, 'notify.autoReply.field');
  if (def.fields.some((f) => f.optionsFrom)) resolveFormDef(def, draftEntries(ctx.site), warnings);
  return warnings;
}

const embed = (id: string) => `<kz-form name="${id}"></kz-form>`;

function usedOn(ctx: RunCtx, id: string): string[] {
  const ids = ctx.site.db.all<{ id: string; html: string }>('SELECT id, html FROM sections').filter((r) => formsIn(r.html).includes(id)).map((r) => r.id);
  const comps = [...ctx.site.components()].filter(([, c]) => formsIn(c.html).includes(id)).map(([n]) => `component:${n}`);
  return [...ids, ...comps];
}

const AUTO_REPLY_PLAN = 'Automatic answers to visitors (notify.autoReply) go out through Cloudflare only on the Workers Paid plan: the free plan sends to confirmed addresses alone. The leads reach the business either way.';

/** `decides`: the call says who gets the leads of this form. That counts from an admin only; others get a warning. */
function saveForm(ctx: RunCtx, raw: unknown, decides: boolean): { def: FormDef; warnings: string[] } {
  const def = normalizeFormDef(FormDefSchema.parse(raw), (raw as { id: string }).id);
  const warnings = checkFormDef(ctx, def);
  const before = ctx.site.forms().get(def.id);
  ctx.site.putForm(ctx.actor.name, def.id, def);
  if (hasScope(ctx.actor.scopes, 'admin') && (decides || stableJson(before?.notify?.to ?? []) !== stableJson(def.notify?.to ?? []))) approveFormRecipients(ctx.site, def);
  const provider = ctx.site.settings().notifications?.provider ?? 'none';
  if (provider === 'none') warnings.push('Notifications are off: leads are stored (leads.list) but nobody is emailed. Turn them on with notifications.set (admin).');
  else if (provider !== 'log' && !recipientsFor(def, ctx.site).length) warnings.push('No recipients: ask an admin to call notifications.set {to}, or to set notify.to on the form.');
  if (provider === 'cloudflare' && def.notify?.autoReply) warnings.push(AUTO_REPLY_PLAN);
  warnings.push(...formRecipientRemarks(ctx.site, [def.id]).map((x) => x.text));
  return { def, warnings };
}

const bookingInput = BookingSchema.extend({ timezone: z.string().min(1).max(64).optional() });
const formBody = {
  fields: z.array(FormFieldSchema).min(1).max(40).optional(),
  submitLabel: localized.optional(),
  success: localized.optional(),
  failure: localized.optional(),
  kind: z.enum(FORM_KINDS).optional(),
  booking: bookingInput.optional(),
  notify: NotifySchema.optional(),
};

define({
  name: 'forms.list', title: 'List forms', scope: 'read',
  description: 'Every form (draft) with its kind, field names, where it is placed and the embed tag.',
  input: o({}),
  run: (ctx) => ({ forms: [...ctx.site.forms()].map(([id, def]) => ({ id, kind: def.kind ?? 'contact', fields: def.fields.map((f) => `${f.name}:${f.type}${f.required ? '*' : ''}`), booking: !!def.booking, notify: def.notify?.to ?? null, usedOn: usedOn(ctx, id), embed: embed(id) })) }),
});

define({
  name: 'forms.get', title: 'Read a form', scope: 'read',
  description: 'The definition, the options as visitors will see them (optionsFrom resolved from the draft), effective notification recipients and where it is placed.',
  input: o({ id: idStr }),
  run(ctx, input) {
    const def = mustForm(ctx, input.id);
    const warnings: string[] = [];
    const resolved = resolveFormDef(def, draftEntries(ctx.site), warnings);
    const options = Object.fromEntries(resolved.fields.filter((f) => f.options).map((f) => [f.name, f.options]));
    return { form: def, resolvedOptions: options, recipients: recipientsFor(def, ctx.site), usedOn: usedOn(ctx, input.id), embed: embed(input.id), warnings };
  },
});

define({
  name: 'forms.create', title: 'Create a form', scope: 'content', write: true, additive: true, atomic: true,
  description: 'Create a form from a preset ("contact": name, phone, email, message; "booking": name, phone, email, service from item type "services", preferred date and time within the opening hours of the site, also when these change later, notes) or from fields. Keys you send override the preset. Field types: text, email, tel, textarea, select, radio, checkbox, date, time, datetime, number, hidden. Labels may be localized {"en":"Name","vi":"Tên"}. booking.timezone defaults to the site time zone. booking.openHours: "business" (follows settings.business.hours) or rows of its own. booking.closedMessage replaces "We are closed on this day" (use it when some days have unknown hours). Place it with <kz-form name="<id>" title="Visible title"></kz-form> (the title is an attribute of the tag) and publish; leads arrive in leads.list and are emailed when notifications are on. Without `success` the visitor reads "Thank you. Your message has been sent."; promise a call or an answer there only when the owner wants it. Without `failure`, when it could not be sent, the visitor reads "Something went wrong. Please try again.", and to call only where settings.business.phone is set. notify.to (recipients of this form) counts at once from an admin token; from others the leads go to the default recipients until an admin sends it, and the answer warns.',
  input: o({ preset: z.enum(['booking', 'contact']).optional(), id: idStr.optional(), ...formBody }),
  example: { preset: 'contact', id: 'contact', notify: { to: ['owner@example.com'], replyToField: 'email' } },
  run(ctx, input) {
    const { preset, id: idIn, booking, ...rest } = input;
    const id = idIn ?? preset ?? 'form';
    if (ctx.site.forms().has(id)) fail('form_exists', `Form "${id}" already exists.`, 'Change it with forms.update, or pass another id.', 'id');
    const base = preset ? presetDef(ctx, preset, id) : { def: undefined, warnings: [] as string[] };
    if (!base.def && !rest.fields) fail('fields_required', 'Send fields, or a preset.', 'Example: {"preset":"contact"} or {"id":"contact","fields":[{"name":"name","label":"Name","required":true}]}.', 'fields');
    const merged: Record<string, unknown> = { ...(base.def ?? {}), id };
    for (const [k, v] of Object.entries(rest)) if (v !== undefined) merged[k] = v;
    const b = { ...(base.def?.booking ?? {}), ...(booking ?? {}) };
    if (booking || base.def?.booking || merged.kind === 'booking') merged.booking = { ...b, timezone: b.timezone ?? ctx.site.settings().timezone };
    const { def, warnings } = saveForm(ctx, merged, true);
    return { id, form: def, embed: embed(id), warnings: [...base.warnings, ...warnings], next: `Put ${embed(id)} in a section (sections.create / sections.patch), then validate and publish.` };
  },
});

define({
  name: 'forms.update', title: 'Change a form', scope: 'content', write: true, atomic: true,
  description: 'JSON merge patch on the definition: objects merge, arrays (fields, options, openHours, to) replace whole, null deletes a key. Read it first with forms.get. Goes live at publish, but for notify.to: who gets the leads changes at once, and only when an admin token sends it (notify:null = the default recipients); otherwise the answer warns.',
  input: o({ id: idStr, patch: z.record(z.string(), z.unknown()) }),
  example: { id: 'booking', patch: { booking: { leadTimeMinutes: 120 }, submitLabel: { en: 'Book now', vi: 'Đặt lịch' } } },
  run(ctx, input) {
    const cur = mustForm(ctx, input.id);
    if ('id' in input.patch && input.patch.id !== input.id) fail('form_id_fixed', 'A form id cannot change.', 'Create a new form with forms.create and delete the old one.', 'patch.id');
    const { notify } = input.patch;
    const sent = 'notify' in input.patch && (!isPlainObject(notify) || 'to' in notify);
    const { def, warnings } = saveForm(ctx, { ...mergePatch(cur as unknown as Record<string, unknown>, input.patch), id: input.id }, sent);
    return { id: input.id, form: def, warnings };
  },
});

define({
  name: 'forms.set', title: 'Create or replace a form', scope: 'content', write: true, atomic: true,
  description: 'Replace a whole form definition (creates it when missing). Prefer forms.create (presets) and forms.update (patches). `submit` is accepted as an alias of submitLabel. notify.to works as in forms.update.',
  input: o({ id: idStr, submit: localized.optional(), ...formBody, fields: z.array(FormFieldSchema).min(1).max(40) }),
  example: { id: 'contact', fields: [{ name: 'name', label: 'Name', type: 'text', required: true }, { name: 'phone', label: 'Phone', type: 'tel', required: true }, { name: 'message', label: 'Message', type: 'textarea' }], submitLabel: 'Send message' },
  run(ctx, input) {
    const { submit, booking, ...rest } = input;
    const raw: Record<string, unknown> = { ...rest, ...(rest.submitLabel === undefined && submit !== undefined ? { submitLabel: submit } : {}) };
    if (booking) raw.booking = { ...booking, timezone: booking.timezone ?? ctx.site.settings().timezone };
    for (const k of Object.keys(raw)) if (raw[k] === undefined) delete raw[k];
    const { def, warnings } = saveForm(ctx, raw, true);
    return { id: def.id, form: def, embed: embed(def.id), warnings };
  },
});

define({
  name: 'forms.delete', title: 'Delete a form', scope: 'content', write: true,
  description: 'Removes the definition from the draft (live until publish). Stored leads are kept. Remove <kz-form> tags first: validate reports missing forms.',
  input: o({ id: idStr }),
  run(ctx, input) {
    mustForm(ctx, input.id);
    ctx.site.deleteForm(ctx.actor.name, input.id);
    return { deleted: input.id, stillPlacedIn: usedOn(ctx, input.id) };
  },
});

// ---------- leads ----------

const statusEnum = z.enum(LEAD_STATUSES);
const isoStr = z.string().regex(/^\d{4}-\d{2}-\d{2}([T ][\d:.]+(Z|[+-]\d{2}:?\d{2})?)?$/, 'An ISO date or time, for example "2027-01-31" or "2027-01-31T09:00:00Z".');
const filters = {
  form: idStr.optional(),
  status: statusEnum.optional(),
  q: z.string().min(1).max(100).optional().describe('Text search in field values.'),
  since: isoStr.optional().describe('created_at >= (ISO).'),
  until: isoStr.optional().describe('created_at < (ISO).'),
};

function leadQuery(f: { form?: string; status?: string; q?: string; since?: string; until?: string; before?: string }): { where: string; params: (string | null)[] } {
  const w: string[] = [];
  const p: string[] = [];
  if (f.form) { w.push('form_id=?'); p.push(f.form); }
  if (f.status) { w.push('status=?'); p.push(f.status); }
  // instr() instead of LIKE: Durable Object SQLite refuses LIKE patterns above 50 bytes. lower() folds ASCII, as LIKE does.
  if (f.q) { w.push('instr(lower(fields), lower(?)) > 0'); p.push(f.q); }
  if (f.since) { w.push('created_at>=?'); p.push(new Date(f.since).toISOString()); }
  if (f.until) { w.push('created_at<?'); p.push(new Date(f.until).toISOString()); }
  if (f.before) { w.push('created_at<?'); p.push(f.before); }
  return { where: w.length ? 'WHERE ' + w.join(' AND ') : '', params: p };
}

function mustLead(ctx: RunCtx, id: string): LeadRow {
  const r = ctx.site.db.get<LeadRow>('SELECT * FROM leads WHERE id=?', id);
  if (!r) fail('lead_not_found', `No lead "${id}".`, 'List leads with leads.list.', 'id');
  return r!;
}

define({
  name: 'leads.list', title: 'List form submissions', scope: 'content',
  description: 'Newest first. Filters: form, status (new|contacted|booked|done|spam), q (text), since/until (ISO). Each lead: fields, locale, page, UTM source, status, notes, createdAt (ISO, UTC) and notify {status: sent|pending|failed|off, error}. Page with offset/limit (next = offset of the next page or null).',
  input: o({ ...filters, limit: z.number().int().min(1).max(500).default(50), offset: z.number().int().min(0).default(0), before: z.string().optional().describe('Older than this created_at (cursor).') }),
  example: { status: 'new', limit: 20 },
  run(ctx, input) {
    const { where, params } = leadQuery(input);
    const total = ctx.site.db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM leads ${where}`, ...params)!.n;
    const rows = ctx.site.db.all<LeadRow>(`SELECT * FROM leads ${where} ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?`, ...params, input.limit, input.offset);
    return { leads: rows.map(leadFromRow), total, offset: input.offset, limit: input.limit, next: input.offset + rows.length < total ? input.offset + rows.length : null };
  },
});

define({
  name: 'leads.get', title: 'Read a submission', scope: 'content',
  description: 'One lead with labelled rows (option labels, long dates, local times) as in the notification email.',
  input: o({ id: z.string().min(1).max(40) }),
  run(ctx, input) {
    const lead = leadFromRow(mustLead(ctx, input.id));
    const s = ctx.site.settings();
    const def = ctx.site.forms().get(lead.form);
    const resolved = def ? resolveFormDef(def, draftEntries(ctx.site)) : { id: lead.form, fields: [] };
    return { ...lead, kind: def?.kind ?? null, rows: leadRows(resolved, lead.fields, s.defaultLocale, s) };
  },
});

define({
  name: 'leads.update', title: 'Set status or notes of a submission', scope: 'content', write: true, atomic: true,
  description: 'Workflow: new → contacted → booked → done; spam hides junk. notes replace the whole note text: send the text that you read as ifNotes, and nothing changes when somebody else wrote there since.',
  input: o({ id: z.string().min(1).max(40), status: statusEnum.optional(), notes: z.string().max(4000).optional(), ifNotes: z.string().max(4000).optional() }),
  example: { id: 'lead_0123456789abcdef', status: 'booked', notes: 'Confirmed by phone for Sat 10:00.' },
  run(ctx, input) {
    const cur = mustLead(ctx, input.id);
    if (input.status === undefined && input.notes === undefined) fail('nothing_to_change', 'Send status and/or notes.', 'Example: {"id":"lead_…","status":"contacted"}.');
    if (input.ifNotes !== undefined && ![input.ifNotes, input.notes].includes(cur.notes ?? '')) fail('notes_changed', 'Somebody else changed the notes since you read them. Nothing was changed.', 'Read them with leads.get, keep what is new, and send the text that you read as ifNotes.', 'ifNotes');
    ctx.site.db.run('UPDATE leads SET status=?, notes=?, updated_at=? WHERE id=?', input.status ?? cur.status, input.notes ?? cur.notes ?? '', ctx.site.iso(), input.id);
    return leadFromRow(mustLead(ctx, input.id));
  },
});

define({
  name: 'leads.export', title: 'Export submissions as CSV', scope: 'content',
  description: 'CSV (RFC 4180, header row) of leads matching the filters, oldest first: id, created_at, form, status, one column per field (field_<name> when it clashes), locale, page, internal_notes, source, notified_at, notify_error. Multi-choice values are joined with "; ".',
  input: o({ ...filters, limit: z.number().int().min(1).max(10_000).default(5000) }),
  example: { form: 'booking', since: '2027-01-01' },
  run(ctx, input) {
    const { where, params } = leadQuery(input);
    const leads = ctx.site.db.all<LeadRow>(`SELECT * FROM leads ${where} ORDER BY created_at ASC, id ASC LIMIT ?`, ...params, input.limit).map(leadFromRow);
    const forms = ctx.site.forms();
    const cols: string[] = [];
    for (const l of leads) for (const f of forms.get(l.form)?.fields ?? []) if (f.type !== 'hidden' && !cols.includes(f.name)) cols.push(f.name);
    for (const l of leads) for (const k of Object.keys(l.fields)) if (!cols.includes(k)) cols.push(k);
    const meta = ['id', 'created_at', 'form', 'status', 'locale', 'page', 'internal_notes', 'source', 'notified_at', 'notify_error'];
    const header = ['id', 'created_at', 'form', 'status', ...cols.map((c) => (meta.includes(c) ? `field_${c}` : c)), 'locale', 'page', 'internal_notes', 'source', 'notified_at', 'notify_error'];
    const lines = leads.map((l) => {
      const vals = cols.map((c) => { const v = l.fields[c]; return Array.isArray(v) ? v.join('; ') : v ?? ''; });
      return [l.id, l.createdAt, l.form, l.status, ...vals, l.locale, l.page ?? '', l.notes, Object.entries(l.source).map(([k, v]) => `${k}=${v}`).join('; '), l.notify.at ?? '', l.notify.error ?? ''].map(String);
    });
    return { csv: csvOf(header, lines), rows: leads.length, columns: header, filename: `${ctx.site.slug}-leads-${ctx.site.iso().slice(0, 10)}.csv` };
  },
});

define({
  name: 'leads.delete', title: 'Delete submissions', scope: 'content', write: true,
  description: 'Permanently deletes leads by id (privacy requests, test data). There is no undo; mark junk as status "spam" instead when unsure.',
  input: o({ ids: z.array(z.string().min(1).max(40)).min(1).max(500) }),
  run(ctx, input) {
    let n = 0;
    ctx.site.db.transaction(() => { for (const id of input.ids) n += ctx.site.db.run('DELETE FROM leads WHERE id=?', id).changes; });
    return { deleted: n };
  },
});

define({
  name: 'leads.renotify', title: 'Re-send lead notifications', scope: 'admin', write: true, openWorld: true,
  description: 'Send the notification of one lead again now (id; add force:true to re-send one that was already delivered), or of every lead whose delivery failed or is waiting for a retry, created since an ISO time (since; spam is skipped). Uses the current notification settings (notifications.set) — fix them first. Each attempt updates the lead (notify.status, error, attempts) and returns per-lead results: sent | retry (failed again, retried automatically) | failed | skipped (already sent).',
  input: o({
    id: z.string().min(1).max(40).optional(),
    since: isoStr.optional().describe('Leads created at or after this time (ISO) that have a delivery error.'),
    force: z.boolean().default(false).describe('With id: send even when the lead was already notified.'),
    limit: z.number().int().min(1).max(100).default(20).describe('With since: at most this many leads per call (each send may wait for the provider).'),
  }),
  example: { since: '2027-01-01T00:00:00Z' },
  async run(ctx, input) {
    if (!!input.id === !!input.since) fail('invalid_input', 'Send exactly one of id or since.', 'Example: {"id":"lead_0123456789abcdef"} or {"since":"2027-01-01"}.');
    const provider = ctx.site.settings().notifications?.provider ?? 'none';
    if (provider === 'none') fail('notify_off', 'Notifications are off (provider "none"): there is nothing to send through.', 'Turn them on with notifications.set {provider, from, secret}, then re-send.');
    let ids: string[];
    let nextSince: string | null = null;
    if (input.id) {
      mustLead(ctx, input.id);
      ids = [input.id];
    } else {
      const rows = ctx.site.db.all<{ id: string; created_at: string }>(
        "SELECT id, created_at FROM leads WHERE notified_at IS NULL AND notify_error IS NOT NULL AND status<>'spam' AND created_at>=? ORDER BY created_at ASC, id ASC LIMIT ?",
        new Date(input.since!).toISOString(), input.limit + 1);
      nextSince = rows.length > input.limit ? rows[input.limit]!.created_at : null;
      ids = rows.slice(0, input.limit).map((r) => r.id);
    }
    const results: Awaited<ReturnType<typeof ctx.platform.notifier.redeliver>>[] = [];
    for (const id of ids) results.push(await ctx.platform.notifier.redeliver(ctx.site, id, { force: input.force }));
    const count = (r: string) => results.filter((x) => x.result === r).length;
    return {
      provider, results,
      summary: { total: results.length, sent: count('sent'), retry: count('retry'), failed: count('failed') + count('missing') + count('off'), skipped: count('skipped') },
      // Leads that failed again still match `since`; continue from the first lead not tried in this call.
      next: nextSince ? { since: nextSince } : null,
    };
  },
});

// ---------- notifications ----------

function notificationsView(ctx: RunCtx) {
  const s = ctx.site.settings();
  const cfg = s.notifications ?? { provider: 'none' as const };
  const counts = ctx.site.db.get<{ pending: number; failed: number; sent: number }>(
    "SELECT SUM(CASE WHEN notified_at IS NULL AND notify_next_at IS NOT NULL THEN 1 ELSE 0 END) AS pending, SUM(CASE WHEN notified_at IS NULL AND notify_next_at IS NULL AND notify_error IS NOT NULL THEN 1 ELSE 0 END) AS failed, SUM(CASE WHEN notified_at IS NOT NULL THEN 1 ELSE 0 END) AS sent FROM leads")!;
  const forms = [...ctx.site.forms()].map(([id, def]) => {
    const unapproved = unapprovedRecipients(def, ctx.site);
    return { form: id, to: recipientsFor(def, ctx.site), ...(unapproved.length ? { unapproved } : {}) };
  });
  const { notifier, ports } = ctx.platform;
  const last = cfg.provider === 'none' ? null : notifier.lastMail(ctx.site);
  const obstacle = cfg.provider === 'none' ? undefined : notifier.obstacle(ctx.site);
  return {
    state: cfg.provider === 'none' || cfg.provider === 'log' ? 'off' as const : obstacle || last?.ok === false ? 'failed' as const : 'on' as const,
    provider: cfg.provider, from: cfg.from ?? null, to: cfg.to ?? [], fallback: fallbackRecipient(ctx.site) || null, businessEmail: businessEmail(ctx.site.settings()) || null, secretSet: ctx.site.secret(NOTIFY_SECRET) !== undefined,
    recipients: forms, deliveries: { sent: counts.sent ?? 0, pending: counts.pending ?? 0, failed: counts.failed ?? 0 },
    problem: notifier.problem(ctx.site), last, obstacle: obstacle ?? null, unheard: notifier.unheard(ctx.site),
    cloudflare: ports.email ? { ready: !ports.email.todo, todo: ports.email.todo ?? null } : null, anyRecipient: notifier.anyRecipient(ctx.site),
  };
}

define({
  name: 'notifications.get', title: 'Read lead notification settings', scope: 'content',
  description: 'state (off: nobody gets an email, also with the provider log; on; failed: the last mail did not go out, or none can), provider (none|cloudflare|resend|webhook|log), sender, default recipients (to), the business email that gets the leads when there are none (fallback; another one than businessEmail, the one in the settings now, as long as no admin has approved that), recipients per form (unapproved: addresses that the form names and no admin has approved, so its leads do not go there), whether a secret is stored (the secret itself is never returned), delivery counts, problem (why mail does not go out, in a sentence without addresses for an owner whose key cannot repair it; null when it does), the last result (last: a test or a lead, with error and fix), obstacle (why nothing can be sent), unheard (forms on the site whose leads nobody hears of: off|log|cannot_send|no_recipients) and cloudflare (null where this installation does not run on Workers; ready, else todo says how to switch it on). anyRecipient, only with the provider cloudflare, else null: whether email reaches addresses that nobody has verified in the Cloudflare account, as buyers need it; false until an admin has said so, and again once Cloudflare has refused such an address.',
  input: o({}),
  run: (ctx) => notificationsView(ctx),
});

define({
  name: 'notifications.set', title: 'Configure lead notifications', scope: 'admin', write: true, atomic: true,
  description: 'Email each new lead to the business. provider "cloudflare" (only on Cloudflare Workers, no secret: from = sender on a domain set up in Cloudflare Email Service, to = addresses confirmed there; the Worker needs deploy:workers --email once, see notifications.get), "resend" (secret = Resend API key, from = sender on a verified domain), "webhook" (secret = https URL that receives the message as JSON, e.g. a Telegram bridge), "log" (writes the would-be message to the server log; needs no secret and no recipients — for testing) or "none". to = default recipients when a form has no notify.to; without them the business email gets the leads, as it is when this call turns notifications on or sends to:null (send businessEmail as you showed it to the owner: when it is another one by now, nothing changes). The notify.to of a form that came from a token without scope admin never counts by itself: the answer names it (recipients[].unapproved) and the leads of that form go to the default recipients. Show form and addresses to the owner, and only when they agree send approve [{form, to}] with exactly these addresses. A later edit of business.email or of notify.to without an admin token does not move the leads. anyRecipient, only for "cloudflare": true when the owner says that the Cloudflare account has the Workers Paid plan. On the free plan only verified addresses get email, so without it nothing is sold with live PayPal. The secret is stored apart from settings: never returned, published, exported or journaled. Takes effect immediately (no publish). Then run notifications.test.',
  input: o({
    // Without the default of the settings: a call that leaves the provider out must not turn notifications off.
    provider: NotificationsSchema.shape.provider.unwrap().optional(),
    from: z.string().min(3).max(200).nullable().optional(),
    to: z.array(emailStr).max(10).nullable().optional(),
    businessEmail: z.string().max(320).nullable().optional().describe('The business email that the owner agreed to, as notifications.get names it.'),
    secret: z.string().min(8).max(2000).nullable().optional().describe('Resend API key or webhook URL; null removes it.'),
    anyRecipient: z.boolean().optional().describe('Only for "cloudflare". true: the account has the Workers Paid plan, so email reaches every address and not only those that are verified there. Ask the owner.'),
    approve: z.array(o({ form: idStr, to: z.array(emailStr).min(1).max(10) })).max(100).optional().describe('Forms whose own recipients get their leads from now on: the addresses that the form names now.'),
  }),
  example: { provider: 'resend', from: `${EXAMPLES.bakery.name} <orders@example.com>`, to: ['owner@example.com'], secret: 're_…' },
  run(ctx, input) {
    const s = ctx.site.settings();
    const cur = s.notifications ?? { provider: 'none' as const };
    const next: Record<string, unknown> = { ...cur };
    if (input.provider !== undefined) next.provider = input.provider;
    if (input.from !== undefined) { if (input.from === null) delete next.from; else next.from = input.from; }
    if (input.to !== undefined) { if (input.to === null) delete next.to; else next.to = input.to; }
    const cfg = NotificationsSchema.parse(next);
    const business = businessEmail(s) || null;
    if (input.businessEmail !== undefined && input.businessEmail !== business) fail('recipients_changed', `The business email is ${business ? `"${business}"` : 'empty'} now, not ${input.businessEmail ? `"${input.businessEmail}"` : 'empty'}. Nothing was changed.`, 'Read notifications.get, and ask the owner again.', 'businessEmail');
    const secret = input.secret === undefined ? ctx.site.secret(NOTIFY_SECRET) : input.secret ?? undefined;
    if (cfg.from && !/^([^<>\r\n"]{0,120}<[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+>|[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+)$/.test(cfg.from.trim())) fail('invalid_from', `"${cfg.from}" is not a sender address.`, 'Use "Name <bookings@example.com>" or "bookings@example.com".', 'from');
    if (input.provider === 'cloudflare') {
      const host = ctx.platform.ports.email;
      if (!host) fail('provider_unavailable', 'The provider "cloudflare" works only where Keelzen itself runs on Cloudflare Workers.', 'Use "resend" or "webhook" here.', 'provider');
      if (host!.todo) fail('provider_not_ready', 'This Worker cannot send email yet.', host!.todo, 'provider');
    }
    if (cfg.provider === 'cloudflare' && !cfg.from) fail('from_required', 'Cloudflare needs a sender address on your own domain.', 'Send from: "Business <website@example.com>" with a domain that is set up in Cloudflare under Compute > Email Service.', 'from');
    if (cfg.provider === 'resend') {
      if (!secret) fail('secret_required', 'Resend needs an API key.', 'Send secret: "re_…" (resend.com → API Keys).', 'secret');
      if (!cfg.from) fail('from_required', 'Resend needs a sender address on a verified domain.', 'Send from: "Business <hello@example.com>" with your own domain.', 'from');
    }
    if (cfg.provider === 'webhook') {
      if (!secret) fail('secret_required', 'The webhook provider needs a URL.', 'Send secret: "https://…" (the URL is kept secret because it often carries a token).', 'secret');
      if (!/^https:\/\/[^\s]+$/.test(secret!)) fail('invalid_webhook', 'The webhook URL must start with https://.', 'Send an https URL as secret.', 'secret');
    }
    for (const [i, { form, to }] of (input.approve ?? []).entries()) {
      const def = ctx.site.forms().get(form) ?? fail('form_not_found', `Form "${form}" does not exist.`, 'List forms with forms.list.', `approve.${i}.form`);
      if (!sameRecipients(def.notify?.to ?? [], to)) fail('recipients_changed', `Form "${form}" names ${def.notify?.to.join(', ') ?? 'no recipients of its own'} now, not ${to.join(', ')}. Nothing was changed.`, 'Read recipients of notifications.get, and ask the owner again.', `approve.${i}.to`);
      approveFormRecipients(ctx.site, def);
    }
    ctx.site.setSettings(ctx.actor.name, { ...s, notifications: cfg });
    if ((cur.provider === 'none' && cfg.provider !== 'none') || (input.to !== undefined && !input.to?.length)) approveBusinessEmail(ctx.site);
    if (input.secret !== undefined) ctx.site.setSecret(NOTIFY_SECRET, input.secret);
    // What was said of Cloudflare counts as long as it stays the provider.
    if (input.anyRecipient !== undefined || cfg.provider !== cur.provider) ctx.platform.notifier.sayAnyRecipient(ctx.site, cfg.provider === 'cloudflare' && input.anyRecipient === true);
    ctx.platform.notifier.forgetLastMail(ctx.site);
    const view = notificationsView(ctx);
    const said: Remark[] = [];
    const missing = view.recipients.filter((r) => !r.to.length).map((r) => r.form);
    if (cfg.provider === 'cloudflare' && [...ctx.site.forms().values()].some((f) => f.notify?.autoReply)) said.push({ note: { code: 'auto_reply' }, text: AUTO_REPLY_PLAN });
    if (cfg.provider !== 'none') said.push(...formRecipientRemarks(ctx.site, [...ctx.site.forms().keys()]));
    if (cfg.provider !== 'none' && cfg.provider !== 'log') {
      if (!cfg.to?.length && missing.length) said.push({ note: { code: 'no_recipients', forms: missing }, text: `No recipients for form(s) ${missing.join(', ')}: their leads are stored but not sent. Set to, or notify.to on the form.` });
    }
    // Products need email more than leads do: with live PayPal nobody can buy while it does not reach the buyers.
    const { shop } = ctx.platform, noMail = products(ctx.site).some((p) => p.onSale) ? shop.mailMissing(ctx.site) : undefined;
    return { ...view, warnings: [], ...remarks(said), ...(noMail ? { selling: `Nobody can buy your products now. ${noMail.message} ${noMail.fix}` } : {}) };
  },
});

define({
  name: 'notifications.test', title: 'Send a test notification', scope: 'publish', write: true, openWorld: true,
  description: 'Sends a sample lead email now through the configured provider, to `to` or the default recipients. Returns the error from the provider (secret redacted) when it fails; `missed` names recipients who did not get it although others did. The admin and notifications.get show the result as the last one.',
  input: o({ to: z.array(emailStr).min(1).max(5).optional() }),
  async run(ctx, input) {
    const r = await ctx.platform.notifier.sendTest(ctx.site, { to: input.to });
    return { sent: true, ...r };
  },
});
