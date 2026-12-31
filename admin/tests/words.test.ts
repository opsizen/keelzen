// What the server refuses or remarks, in words for a person: every code of the source has some, in every language, and what stops a publish
// leads to the place where it is repaired.
import fs from 'node:fs';
import path from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { LANGS, loadDict, translate, type Vars } from '../src/i18n';
import { ApiError } from '../src/lib/api';
import { CHECKED, notesOf, type Issue } from '../src/lib/issues';
import { detailsOf, REFUSED, refused, remarksOf, told, wordsFor, type T } from '../src/lib/refused';

const root = path.join(import.meta.dirname, '../../src');
const source = (dir = root): string => fs.readdirSync(dir, { withFileTypes: true }).map((e) => (e.isDirectory() ? (e.name === 'generated' ? '' : source(path.join(dir, e.name))) : e.name.endsWith('.ts') ? fs.readFileSync(path.join(dir, e.name), 'utf8') : '')).join('\n');
const inLang = (id: string) => ((key: string, vars?: Vars) => translate(id, key, vars)) as T;
const en = inLang('en');
beforeAll(async () => { for (const l of LANGS) await loadDict(l.id); });

/** A person can meet these, but there is nothing better to say than the general sentence; what the server said stands behind the toggle. */
const GENERAL = ['internal', 'other_origin', 'deploy_unavailable', 'bundle_too_large', 'esbuild_missing', 'worker_missing', 'forms_missing', 'implicit_element', 'nothing_paid'];
/** No screen of the admin sends what these refuse: commands and inputs that only agents, programs and the command line use, and answers to visitors. */
const AGENTS = ['batch_nested', 'batch_slow', 'broken_html', 'confirm_mismatch', 'duplicate_field', 'entry_exists', 'fetch_failed', 'fields_required', 'forbidden_attr', 'form_exists', 'form_id_fixed',
  'import_closed', 'import_elsewhere', 'import_language', 'import_no_wordpress', 'import_not_begun', 'import_refused', 'import_running', 'import_too_big', 'incomplete', 'invalid_attr', 'invalid_base64', 'invalid_body',
  'invalid_client', 'invalid_client_metadata', 'invalid_json', 'invalid_limit', 'invalid_notify', 'invalid_path', 'invalid_pattern', 'invalid_position', 'invalid_redirect_uri', 'invalid_schema', 'invalid_timezone', 'invalid_url_pattern', 'lead_empty', 'lead_file_unsupported',
  'lead_invalid', 'lead_unknown_form', 'method_not_allowed', 'move_into_self', 'nothing_to_change', 'nothing_to_undo', 'options_required', 'out_not_empty', 'outside_root', 'page_exists', 'page_is_home', 'part_too_large', 'path_required', 'paypal_url', 'product_not_on_sale', 'rate_limited', 'ref_type_unknown', 'reserved_field',
  'rollback_failed', 'section_exists', 'setup_done', 'site_required', 'spam', 'temporarily_unavailable', 'topic_not_found', 'type_without_pages', 'unknown_op', 'unknown_setting', 'unsupported_file', 'upload_required', 'url_forbidden', 'use_notifications_set', 'use_theme_css', 'void_element',
  // Files from an address, which the admin does not fetch, and what buyers alone can meet.
  'no_ranges', 'order_not_renewable', 'url_not_https',
  // Discount codes, for which the admin has no screen.
  'code_in_use', 'code_taken', 'currency_mismatch', 'discount_not_found', 'percent_or_amount'];
/** Remarks on something that was done (remarksOf). */
const NOTES = { leads_elsewhere: { now: 'new@example.com', to: 'old@example.com' }, form_recipients: { form: 'contact', kind: 'contact' }, no_recipients: { forms: ['contact'] }, auto_reply: {}, original_gone: { file: 'a.jpg' }, address_gone: { domain: 'www.example.com' }, language_moved: { from: 'en', to: 'vi' }, home_missing: { locale: 'vi' }, language_hidden: { locale: 'nb' }, domain_not_mapped: { to: 'example.com' } };

/** One of everything that a sentence can name. */
const DATA = {
  max: 15 * 1024 * 1024, holder: { kind: 'page', id: 'p', title: 'Prices' }, title: 'Prices', total: 7, users: ['A', 'B', 'C', 'D', 'E'].map((title) => ({ title })), name: 'News', script: 'logo', element: 'my-logo', is: 'png', ends: 'jpg', minutes: 3, site: 'demo', type: 'money',
  at: { kind: 'page', id: 'p', title: 'Prices', section: 's', nr: 2 }, by: { kind: 'page', id: 'q', title: 'Rooms' }, path: '/x', starts: '/vi/', from: '/x', to: '/y', label: 'Rooms', file: '/media/a.jpg', text: 'Your text', time: '25:00', n: 2, mb: 12.5,
} as const;

describe('the words for a refusal', () => {
  it('there are some for every code of the server, or it is known who alone can meet it', () => {
    const code = source();
    const found = new Set([/\b(?:fail|KzError|warn|refuse)\(\s*'([a-z][a-z0-9_]+)'/g, /\bjsonError\([^,()]+, [^,]+, '([a-z_]+)'/g, /\bcode: '([a-z][a-z0-9_]+)'/g, /\bcode: [^,\n]*\? '([a-z_]+)' : '([a-z_]+)'/g].flatMap((r) => [...code.matchAll(r)].flatMap((m) => m.slice(1))));
    expect(found.size).toBeGreaterThan(200);
    const own = [...Object.keys(REFUSED), ...Object.keys(CHECKED), ...Object.keys(NOTES), 'invalid_input'], none = [...GENERAL, ...AGENTS];
    expect([...found].filter((c) => !own.includes(c) && !none.includes(c)).sort()).toEqual([]);
    // Nor is a code kept that the server does not have any more, or one in two places. Three are of the admin itself (api.ts).
    expect(none.filter((c) => !found.has(c) || own.includes(c))).toEqual([]);
    expect([...Object.keys(REFUSED), ...Object.keys(CHECKED)].filter((c) => !found.has(c) && !['network', 'error', 'not_found'].includes(c))).toEqual([]);
  });

  it.each(LANGS.map((l) => l.id))('%s: they name what the data name, and never repeat the server', (id) => {
    const t = inLang(id), bad: string[] = [];
    const look = (code: string, text: string | undefined) => { if (!text || /[{}]|undefined|SERVER|^[a-z]+\.[\w.]+$/.test(text)) bad.push(`${code}: ${text}`); };
    for (const code of Object.keys(REFUSED)) if (code !== 'error') look(code, wordsFor(new ApiError({ code, message: 'SERVER', fix: 'SERVER', field: 'slug', data: DATA }), t));
    for (const code of GENERAL) look(code, told(new ApiError({ code, message: 'SERVER' }), t));
    for (const code of Object.keys(CHECKED)) look(code, notesOf([{ code, message: 'SERVER', fix: 'SERVER', where: 'page:p', data: DATA as unknown as Issue['data'] }], { slug: 'demo', menus: { top: 'main', foot: 'footer' }, lang: id }, t)[0]!.text);
    for (const [code, more] of Object.entries(NOTES)) look(code, remarksOf({ warnings: ['SERVER'], notes: [{ code, ...more }] }, t).map((x) => x.text).join());
    expect(bad).toEqual([]);
  });

  it('a list that Keelzen makes itself has the name that it has on the screen', () => {
    const says = (code: string, name: string) => wordsFor(new ApiError({ code, message: '', data: { name } }), inLang('nb'));
    for (const code of ['type_in_use', 'type_exists']) expect(['Article', 'Category', 'Author', 'Nyheter'].map((name) => /«(.+?)»/.exec(says(code, name)!)![1])).toEqual(['Artikler', 'Kategorier', 'Forfattere', 'Nyheter']);
  });

  it('what the server said is kept for support where ours say less, and only there', () => {
    const e = new ApiError({ code: 'some_new_code', message: 'Call x.y {"id":1}.', fix: 'Then z.' });
    expect(told(e, en)).toBe(translate('en', 'refused.general'));
    expect(detailsOf(e, en)).toBe('Call x.y {"id":1}. Then z. (some_new_code)');
    expect(refused(e, en, ['title'])).toEqual({ form: translate('en', 'refused.general'), details: 'Call x.y {"id":1}. Then z. (some_new_code)' });
    expect(detailsOf(new ApiError({ code: 'page_not_found', message: 'No page' }), en)).toBeUndefined();
    expect(remarksOf({ warnings: ['Something new.'] }, en)).toEqual([{ text: translate('en', 'note.general'), details: 'Something new.' }]);
  });

  it('an input is told by the rule that it broke', () => {
    const input = (issue: object) => refused(new ApiError({ code: 'invalid_input', message: 'x', data: [{ field: 'title', message: 'Too big: expected string to have <=200 characters', ...issue }] }), en, ['title']).title;
    expect([input({ code: 'too_big', max: 200 }), input({ code: 'too_small', min: 1 }), input({ code: 'invalid_type' })]).toEqual(['This is too long: 200 characters at most.', 'Fill in this field.', 'This does not fit here. Please check it.']);
  });
});

describe('what the check found', () => {
  const around = { slug: 'demo', types: [{ id: 'article', kind: 'article' }, { id: 'price' }] as never, menus: { top: 'main', foot: 'footer' }, lang: 'en' };
  const issue = (code: string, where: string, data?: Issue['data']): Issue => ({ code, message: 'm', fix: 'f', where, data });
  it('says the same thing once, with every place', () => {
    const sample = (nr: number) => issue('sample_text', `section:s${nr}`, { at: { kind: 'page', id: 'home', title: 'Home', section: `s${nr}`, nr }, text: `Text ${nr}` });
    expect(notesOf([sample(1), sample(1), sample(2), sample(4)], around, en)).toEqual([{ code: 'sample_text', text: translate('en', 'check.sample'), places: [1, 2, 4].map((n) => ({ name: `Home, section ${n}`, to: `#/s/demo/pages/home/sections/s${n}` })) }]);
  });
  it('a main language without a start page is named, with what can be done about it', () => {
    const said = (where: string, data?: Issue['data']) => notesOf([issue('no_home', where, data)], around, en)[0]!.text;
    expect(said('pages', { locale: 'vi', from: 'en' })).toMatch(/^There is no start page in Vietnamese yet.+Translate the one you have/);
    expect(said('settings.locales', { locale: 'vi', from: 'en' })).toContain('Under “Settings” you can say which language it is');
    expect(said('pages', { locale: 'vi' })).toMatch(/^Your website has no start page/);
  });
  it('names which of the two pages for buyers is missing', () => {
    expect(['privacy', 'terms'].map((k) => notesOf([issue('legal_page', `settings.legal.${k}`)], around, en)[0]!.text.split(' is a draft')[0])).toEqual(['The privacy page', 'The page with your terms']);
  });
  it('writes an address with its letters', () => {
    const said = (x: Issue) => notesOf([x], around, en)[0]!.text, to = '/caf%C3%A9?x=1#top';
    for (const x of [issue('broken_link', 'page:a', { to }), issue('broken_link', 'settings.dock', { to }), issue('link_gone', 'page:a', { to }), issue('broken_link', 'menu:main:de', { at: { kind: 'menu', id: 'main' }, to, label: 'X' })]) expect(said(x)).toContain('/café?x=1#top');
  });
  it('leads to the menu, the page, the article, the entry and the settings', () => {
    const to = (x: Issue) => notesOf([x], around, en)[0]!.places[0];
    expect([
      to(issue('broken_link', 'menu:main:de', { at: { kind: 'menu', id: 'main', locale: 'de' }, to: '/x', label: 'X' })),
      to(issue('duplicate_path', 'page:a', { at: { kind: 'page', id: 'a', title: 'About' }, path: '/a' })),
      to(issue('image_missing', 'entry:n', { at: { kind: 'entry', id: 'n', title: 'News', type: 'article' }, file: '/media/a.jpg' })),
      to(issue('image_missing', 'entry:c', { at: { kind: 'entry', id: 'c', title: 'Cut & dry', type: 'price' }, file: '/media/a.jpg' })),
      to(issue('icon_missing', 'settings.icon')), to(issue('legal_page', 'settings.legal.terms')), to(issue('domain_not_mapped', 'settings.primaryDomain', { to: 'example.org' })), to(issue('no_home', 'pages', { locale: 'vi', from: 'en' })), to(issue('no_home', 'settings.locales', { locale: 'vi', from: 'en' })),
    ]).toEqual([
      { name: 'Menu: At the top', to: '#/s/demo/menus/main/de' }, { name: 'About', to: '#/s/demo/pages/a' }, { name: 'News', to: '#/s/demo/blog/edit/n' }, { name: 'Cut & dry', to: '#/s/demo/items/price?find=Cut%20%26%20dry' },
      { name: 'Settings', to: '#/s/demo/settings/name' }, { name: 'Settings', to: '#/s/demo/settings/pages' }, { name: 'Settings', to: '#/s/demo/settings/address' }, { name: 'Pages', to: '#/s/demo/pages' }, { name: 'Settings', to: '#/s/demo/settings/languages' },
    ]);
  });
});
