// What the server refuses, in words for a person and by field of the form. The server's own words are for agents: they name commands, ids and
// inputs, in English. So a person reads what this file makes of the code and the data that come with them; where it has nothing better than
// "that did not work", the server's words stand behind "Details for support" (detailsOf).
import type { useT } from '../i18n';
import { ApiError, isCutOff, type Issue } from './api';
import { formName, partName } from './own';
import { MAX_MEDIA_BYTES } from './upload';

export type T = ReturnType<typeof useT>;
type Data = Record<string, any>;
/** A key of the i18n tables, or what makes a sentence of the data; undefined: the data say nothing, so the general sentence comes. */
type Say = string | ((d: Data, t: T, e: ApiError) => string | undefined);

/** An error of the admin itself whose text is written for the person already. */
export class Said extends Error {
  constructor(message: string, readonly field?: string) { super(message); }
}

const inMB = (bytes: number) => Math.round((bytes / 1024 / 1024) * 10) / 10;
/** The file, when the server takes one of its size; said before it is sent, because a large one takes minutes. */
export function fitting(f: File, t: T): File {
  if (f.size > MAX_MEDIA_BYTES) throw new Said(t('refused.tooLarge', { mb: inMB(MAX_MEDIA_BYTES) }));
  return f;
}
const size: Say = (d, t) => (d.max ? t('refused.tooLarge', { mb: inMB(d.max) }) : t('refused.tooMuch'));
const taken: Say = ({ holder: h }, t) => h && t(h.kind === 'page' ? 'refused.page' : 'refused.entry', { title: h.title });
const FIELD: Record<string, string> = { money: 'refused.number', number: 'refused.number', date: 'refused.date', url: 'refused.link', image: 'refused.picture' };
const NAMES = 5;
/** Why PayPal sends no money back, as far as it says so. */
const REFUND = ['late', 'balance', 'dispute', 'permission', 'account'];
/** The first of them by title, and how many more there are. */
const titles = (t: T, list: { title: string }[], total: number) => [...list.slice(0, NAMES).map((x) => x.title), ...(total > NAMES ? [t('media.others', { n: total - NAMES })] : [])];

/** By the code of the server. A code that is not here has no words of its own; tests/words.test.ts names those that only agents can meet. */
export const REFUSED: Record<string, Say> = {
  // The way to the server, and who asks.
  network: 'refused.network',
  error: (_, t, e) => (isCutOff(e) ? t('refused.network') : e.status === 413 ? t('refused.tooMuch') : undefined),
  unauthorized: 'auth.ended', forbidden: 'refused.role', unknown_command: 'refused.outdated',
  sign_in_failed: 'auth.err.wrong', https_needed: 'auth.err.https', too_many_tries: ({ minutes = 1 }, t) => t('auth.err.tooMany', { n: minutes }),
  password_short: 'invite.err.short', password_long: 'invite.err.long', password_common: 'invite.err.common', invitation_ended: 'invite.endedText',
  person_exists: 'people.taken', last_admin: 'people.lastAdmin', invalid_email: 'refused.email', invalid_name: 'refused.required', invalid_role: 'refused.everySite', invalid_scopes: 'refused.everySite',
  // Somebody else was faster.
  ...Object.fromEntries(['page', 'entry', 'section', 'media', 'form', 'lead', 'person', 'token', 'app', 'script', 'component', 'type', 'revision', 'snapshot'].map((x) => [`${x}_not_found`, 'refused.gone'])), not_found: 'refused.gone',
  ...Object.fromEntries(['page', 'entry', 'section', 'settings', 'recipients', 'notes'].map((x) => [`${x}_changed`, 'refused.changed'])), path_not_found: 'refused.changed', text_not_found: 'refused.changed', field_unknown: 'refused.changed',
  site_not_found: 'refused.noSite', not_a_site: 'refused.noSite', changed_later: 'refused.later', changed_since: 'refused.changed', used_elsewhere: 'refused.changed', draft_changed: 'publish.again', snapshot_corrupt: 'refused.version',
  // It is still needed elsewhere.
  entry_in_use: ({ title, total, users }, t) => users && t('refused.inUse', { title, names: titles(t, users, total) }),
  type_in_use: ({ name }, t) => name && t('refused.typeInUse', { name: partName(t, name) }), font_in_use: 'refused.fontInUse',
  // Addresses and links.
  address_taken: taken, slug_taken: taken, address_reserved: 'refused.server', invalid_slug: 'refused.slug', page_has_no_address: 'refused.pageNoAddress',
  bad_path: (_, t, e) => (e.field === 'slug' ? t('refused.slug') : t('refused.path')), redirect_loop: 'refused.loop', invalid_link: 'refused.link', invalid_image: 'refused.picture',
  address_language: ({ path, starts }, t) => starts && t(`${path}/`.startsWith(starts) ? 'refused.otherLanguage' : 'refused.ownLanguage', { starts }),
  site_exists: 'refused.site', site_limit: 'refused.siteLimit', invalid_domain: 'refused.domain', domain_taken: ({ site }, t) => site && t('refused.domainTaken', { site }),
  // What somebody wrote or chose.
  field_required: 'refused.required', field_invalid: ({ type }, t) => t(FIELD[type] ?? 'refused.value'), ref_not_found: 'refused.choice', unsafe_html: 'refused.unsafe', unsafe_css: 'refused.css',
  invalid_section_root: 'refused.sectionRoot', no_root: 'refused.sectionRoot', empty_html: 'refused.sectionRoot',
  invalid_parent: ({ of }, t) => t(of === 'entry' ? 'refused.parentCategory' : 'refused.parent'), translation_exists: ({ both, total }, t) => (both ? t('refused.inBoth', { names: titles(t, both, total) }) : t('refused.translation')), locale_not_enabled: 'refused.language', unknown_locale: 'refused.language', invalid_locales: 'refused.mainLanguage', language_in_use: 'settings.languageGone', nothing_written: 'refused.gone', invalid_hours: 'refused.time',
  element_undefined: 'refused.logoScript', logo_needs_picture: 'refused.logoPicture', type_exists: ({ name }, t) => name && t('refused.blog', { name: partName(t, name) }),
  // Files, fonts and scripts.
  too_large: size, unsupported_type: ({ film, font }, t) => t(font ? 'refused.fontType' : film ? 'refused.film' : 'refused.fileType'), extension_mismatch: ({ is, ends }, t) => is && t('refused.ending', { is, ends }),
  empty_file: 'refused.emptyFile', unsafe_svg: 'refused.svg', media_exists: 'refused.fileTaken', part_missing: 'refused.upload', upload_not_found: 'refused.upload',
  font_taken: 'refused.fontTaken', font_unknown: 'refused.fontGone', font_not_found: 'refused.fontGone', font_unreadable: 'refused.fontDamaged', license_missing: 'refused.license',
  too_many_fonts: 'refused.full', too_many_files: 'refused.full', too_many_scripts: 'refused.full',
  elements_missing: 'refused.elements', bad_element_name: 'refused.element', element_taken: ({ script, element }, t) => script && t('refused.elementTaken', { script, element }),
  // Publishing, email and the copy at Cloudflare.
  publish_blocked: 'refused.blocked', not_published: 'refused.notPublished',
  invalid_from: 'refused.sender', from_required: 'refused.needSender', secret_required: 'refused.required', invalid_webhook: 'refused.https', provider_unavailable: 'refused.mailHost', provider_not_ready: 'refused.mailHost',
  notify_off: 'refused.mailOff', notify_no_recipients: 'refused.mailNobody', notify_failed: 'mail.why.refused',
  // Selling. A price that is too high for the launch is said at its field; everything about PayPal has what PayPal answered behind it.
  currency_not_supported: 'refused.shop.currency', invalid_price: 'refused.shop.launch', product_not_found: 'refused.gone', product_in_use: ({ unfinished }, t) => t(unfinished ? 'refused.shop.unpaid' : 'refused.shop.inUse'),
  paypal_not_connected: 'refused.shop.connect', paypal_denied: 'refused.shop.account', paypal_refused: 'refused.shop.paypal', paypal_unreachable: 'refused.shop.silent', email_required: ({ why }, t) => t(why === 'only_verified' ? 'refused.shop.verified' : 'refused.shop.email'),
  version_required: 'refused.shop.needVersion', version_needed: 'refused.shop.lastVersion', version_not_found: 'refused.gone', version_released: 'refused.shop.released', version_empty: 'refused.shop.noFile', upload_unfinished: 'refused.shop.unfinished',
  file_not_found: 'refused.gone', wrong_part: 'refused.upload', checksum_mismatch: 'refused.shop.damaged',
  order_not_found: 'refused.gone', order_not_paid: 'refused.shop.notPaid', order_is_real: 'refused.shop.real', number_mismatch: 'refused.shop.ordered', order_is_renewal: 'refused.shop.renewal', updates_too_short: 'refused.shop.short', date_in_future: 'refused.shop.future', amount_mismatch: 'refused.changed', paypal_not_asked: 'refused.shop.notAsked', payment_unknown: 'refused.shop.moneyAsked',
  code_taken: 'refused.code.taken', code_in_use: ({ unfinished }, t) => t(unfinished ? 'refused.code.unpaid' : 'refused.code.inUse'), currency_mismatch: 'refused.code.currency', percent_or_amount: 'refused.required', discount_not_found: 'refused.gone', nothing_paid: 'refused.shop.nothingPaid', refunds_off: 'refused.shop.refundsOff',
  refund_refused: ({ why }, t) => t(REFUND.includes(why) ? `refused.refund.${why}` : 'refused.refund.other'),
  cloudflare_credentials: 'refused.cfKey', cloudflare_api: 'refused.cf', deploy_failed: 'refused.cfFailed', not_deployed: 'refused.cfNone', capitals_only: ({ path, to }, t) => path && t('refused.capitals', { path, to }),
};
/** Here the server knows more than our words say: what another service answered, or which part of a code is meant. */
const MORE = new Set(['notify_failed', 'notify_off', 'provider_not_ready', 'provider_unavailable', 'cloudflare_credentials', 'cloudflare_api', 'deploy_failed', 'unsafe_html', 'unsafe_css', 'unsafe_svg', 'invalid_section_root', 'paypal_denied', 'paypal_refused', 'paypal_unreachable', 'email_required', 'refund_refused']);

/** Words for a refusal with a reason of its own; undefined: there are only the general ones. */
export function wordsFor(e: ApiError, t: T): string | undefined {
  const say = Object.hasOwn(REFUSED, e.code) ? REFUSED[e.code] : undefined;
  return typeof say === 'string' ? t(say) : say?.((e.data ?? {}) as Data, t, e) || undefined;
}

/** Words for an input that does not have the right form: by the field where it has rules of its own, else by the rule that was broken. */
export function formOf(x: Issue, t: T): string {
  const field = (x.field ?? '').replace(/\.\d+$/, '').split('.').at(-1)!;
  if (['slug', 'locales', 'currency', 'email'].includes(field)) return t(`refused.${field}`);
  if (x.code === 'too_small' && (x.min ?? 1) <= 1) return t('refused.required');
  if (x.code === 'too_big' && x.max && /character|string/i.test(x.message)) return t('refused.tooLong', { max: x.max });
  if (x.code === 'invalid_format' && x.format === 'url') return t('refused.link');
  if (x.code === 'invalid_format' && x.format === 'email') return t('refused.email');
  return t('refused.value');
}

/** The refusal in one sentence, for a message that stands beside no field. `labels`: what the screen calls the fields that the server names. */
export function told(e: unknown, t: T, labels: Record<string, string> = {}): string {
  if (e instanceof Said) return e.message;
  if (!(e instanceof ApiError)) return t('refused.general');
  if (e.code === 'field_required' && e.field) return t('refused.requiredField', { field: labels[e.field] ?? e.field.replace(/^fields\./, '') });
  const input = e.code === 'invalid_input' ? e.issues[0] ?? { field: e.field, message: '' } : undefined;
  const words = input ? (labels[input.field ?? ''] ? formOf(input, t) : t('refused.input')) : wordsFor(e, t);
  const label = labels[(input ?? e).field ?? ''];
  return !words ? t('refused.general') : label ? t('common.pair', { label, value: words }) : words;
}

/** What the server said itself, for whoever helps; undefined where our words say all of it. */
export function detailsOf(e: unknown, t: T): string | undefined {
  if (e instanceof Said) return undefined;
  if (!(e instanceof ApiError)) return e instanceof Error ? `${e.name}: ${e.message}` : String(e);
  if (wordsFor(e, t) && !MORE.has(e.code)) return undefined;
  const own = [e.message, e.fix, ...e.issues.map((x) => [x.field ?? x.where, x.message, x.fix].filter(Boolean).join(' '))];
  return [...new Set(own.filter(Boolean)), `(${e.code})`].join(' ');
}

/** The refusal by field of the form; under `form` what belongs to none of `fields`, with the server's own words under `details` where ours do not say it. */
export function refused(e: unknown, t: T, fields: string[]): Record<string, string> {
  const at = (field = '') => fields.find((f) => f === field) ?? fields.find((f) => field.startsWith(f + '.')) ?? 'form';
  const out: Record<string, string> = {};
  if (e instanceof ApiError && e.code === 'invalid_input') for (const x of e.issues) if (at(x.field) !== 'form') out[at(x.field)] ??= formOf(x, t);
  if (Object.keys(out).length) return out;
  const field = e instanceof ApiError || e instanceof Said ? at(e.field) : 'form', details = detailsOf(e, t);
  const words = e instanceof Said ? e.message : e instanceof ApiError ? wordsFor(e, t) : undefined;
  return field !== 'form' && words ? { [field]: words } : { form: told(e, t), ...(details ? { details } : {}) };
}

/** The same by the names that the server gives the fields, for a screen that shows each beside its own. What belongs to no field is not in it. */
export function fieldErrors(e: unknown, t: T): Record<string, string> {
  const out: Record<string, string> = {};
  if (e instanceof Said && e.field) out[e.field] = e.message;
  if (!(e instanceof ApiError)) return out;
  if (e.code === 'invalid_input') for (const x of e.issues) if (x.field) out[x.field] ??= formOf(x, t);
  const words = wordsFor(e, t);
  if (e.field && words) out[e.field] = words;
  return out;
}

/** What a command did but wants to be known: `notes` say it by code, `warnings` for agents. */
export interface Remarked { warnings?: string[]; notes?: ({ code: string } & Record<string, unknown>)[] }
const NOTES: Record<string, (d: Data, t: T, language: (l: string) => string) => string> = {
  leads_elsewhere: ({ now, to }, t) => (!now ? t('note.emailGone', { to }) : to ? t('mail.moved', { now, to }) : t('mail.movedNobody', { now })),
  form_recipients: ({ form, kind }, t) => t('note.form', { form: formName(t, form, kind) }),
  no_recipients: ({ forms }, t) => t('mail.unheardNoAddress', { forms }),
  auto_reply: (_, t) => t('note.autoReply'),
  original_gone: ({ file }, t) => t('note.original', { file }),
  address_gone: ({ domain }, t) => t('note.addressGone', { domain }),
  language_moved: ({ from, to }, t, language) => t('note.languageMoved', { from: language(from), to: language(to) }),
  home_missing: ({ locale }, t, language) => t('note.homeMissing', { language: language(locale) }),
  language_hidden: ({ locale }, t, language) => t('note.languageHidden', { language: language(locale) }),
  domain_not_mapped: ({ to }, t) => t('check.mainAddress', { to }),
};
/** Those remarks in words for a person. `language`: the name of one in a sentence. */
export function remarksOf(r: Remarked, t: T, language = (l: string) => l): { text: string; details?: string }[] {
  const known = (r.notes ?? []).flatMap((x) => (NOTES[x.code] ? [NOTES[x.code]!(x, t, language)] : []));
  const all = known.length === (r.warnings?.length ?? 0);
  return [...known.map((text) => ({ text })), ...(all ? [] : [{ text: t('note.general'), details: r.warnings!.join(' ') }])];
}
